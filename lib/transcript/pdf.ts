/**
 * The printed SFA transcript, US Letter, portrait.
 *
 * Page 1 on: one block per school year, one row per course. Then credits and
 * GPA, graduation requirements, the grading scale, how to read it, and the
 * signature block at the foot of the last page. Then the earlier schools'
 * scanned transcripts from the student's profile. Every page, scans included, carries the school's header
 * and footer; a scan is fitted between them so neither covers it.
 *
 * Headings and labels are in title case (school style). The only color is
 * the accent blue; everything else is ink and gray, so it photocopies.
 *
 * pdf-lib does both the drawing and the joining, so scans keep their quality.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  concatTransformationMatrix,
  degrees,
  drawObject,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRef,
  PDFStream,
  popGraphicsState,
  pushGraphicsState,
  rgb,
  StandardFonts,
  type PDFFont,
  type PDFImage,
  type PDFPage,
} from "pdf-lib";
import {
  GRADE_SCALE,
  type CourseResult,
  type TermGrade,
  type TranscriptResult,
  type YearResult,
} from "./rules";
import { gradeSaved, shortYear, type TranscriptData } from "./schema";
import type { Signer } from "./signer";

export interface TranscriptStudent {
  name: string;
  /** Already formatted for reading. */
  dateOfBirth: string;
  gradeLevel: string;
}

export interface TranscriptScan {
  name: string;
  bytes: Uint8Array;
}

/** A scan that can't be added. Its message names the file, because an
 *  official copy must never go out silently missing one. */
export class TranscriptScanError extends Error {}

const W = 612;
const H = 792;
const M = 43;
const RIGHT = W - M;
/** Kept clear at the bottom: the footer, inside the half inch that some
 *  printers can't reach. */
const BOTTOM = 56;
/** Where content starts on page 2 and after, under the short header. */
const TOP = 78;

const SCHOOL = {
  name: "SailFuture Academy",
  address: "2154 27th Ave N, St. Petersburg, FL 33713",
  phone: "727-902-7641",
  site: "sailfutureacademy.org",
};

const INK = rgb(0.067, 0.094, 0.153);
const GRAY = rgb(0.36, 0.39, 0.45);
const LINE = rgb(0.86, 0.87, 0.89);
const BLUE = rgb(0.141, 0.341, 0.863);

/** The standard PDF fonts only hold Latin characters. */
const WINANSI =
  /[\x20-\x7E\xA0-\xFF€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]/;
/** Letters that don't come apart into a plain one plus an accent. */
const PLAIN: Record<string, string> = { Ł: "L", ł: "l", Đ: "D", đ: "d", ı: "i" };
const safe = (s: string) =>
  [...s.normalize("NFC")]
    .map((ch) => {
      if (WINANSI.test(ch)) return ch;
      if (/\s/.test(ch)) return " ";
      const base = PLAIN[ch] ?? ch.normalize("NFD")[0];
      return WINANSI.test(base) ? base : "?";
    })
    .join("");

/** Width as drawn. pdf-lib measures with kerning but draws without it, which
 *  pushes right-aligned text past the margin. */
const widths = new WeakMap<PDFFont, Map<string, number>>();
function widthOf(font: PDFFont, text: string, size: number) {
  let known = widths.get(font);
  if (!known) widths.set(font, (known = new Map()));
  let w = 0;
  for (const ch of text) {
    let one = known.get(ch);
    if (one === undefined) known.set(ch, (one = font.widthOfTextAtSize(ch, 1)));
    w += one;
  }
  return w * size;
}

type Align = "left" | "center" | "right";

class Sheet {
  page!: PDFPage;
  /** Distance from the top of the page to the next thing drawn. */
  y = 0;

  constructor(
    readonly doc: PDFDocument,
    readonly regular: PDFFont,
    readonly bold: PDFFont
  ) {
    this.newPage();
  }

  newPage() {
    this.page = this.doc.addPage([W, H]);
    this.y = TOP;
  }

  /** Start a new page when `height` doesn't fit on this one. */
  room(height: number) {
    if (this.y + height > H - BOTTOM) this.newPage();
  }

  text(
    value: string,
    x: number,
    y: number,
    o: {
      size?: number;
      bold?: boolean;
      color?: typeof INK;
      align?: Align;
      /** Shrinks the text, down to half size, to stay this wide. */
      max?: number;
    } = {}
  ) {
    const s = safe(value);
    if (!s) return 0;
    const font = o.bold ? this.bold : this.regular;
    let size = o.size ?? 7.9;
    let w = widthOf(font, s, size);
    if (o.max && w > o.max) {
      size = Math.max(size * 0.5, (size * o.max) / w);
      w = widthOf(font, s, size);
    }
    const left =
      o.align === "center" ? x - w / 2 : o.align === "right" ? x - w : x;
    this.page.drawText(s, {
      x: left,
      y: H - y,
      size,
      font,
      color: o.color ?? INK,
    });
    return w;
  }

  wrap(value: string, width: number, size: number): string[] {
    const lines: string[] = [];
    let line = "";
    for (const word of safe(value).split(" ")) {
      const next = line ? `${line} ${word}` : word;
      if (line && widthOf(this.regular, next, size) > width) {
        lines.push(line);
        line = word;
      } else line = next;
    }
    return line ? [...lines, line] : lines;
  }

  rule(x1: number, x2: number, y: number, thickness = 0.5, color = LINE) {
    this.page.drawLine({
      start: { x: x1, y: H - y },
      end: { x: x2, y: H - y },
      thickness,
      color,
    });
  }

  vrule(x: number, y1: number, y2: number) {
    this.page.drawLine({
      start: { x, y: H - y1 },
      end: { x, y: H - y2 },
      thickness: 0.5,
      color: LINE,
    });
  }
}

const one = (n: number) => n.toFixed(1);
/** Credits print as 1.0 and 0.5, and as 0.25 when they need to. */
const credit = (n: number) =>
  Math.abs(n * 10 - Math.round(n * 10)) < 1e-9 ? n.toFixed(1) : n.toFixed(2);
const two = (n: number | null) => (n === null ? "" : n.toFixed(2));
const term = (t: TermGrade) => (t === null ? "" : t === "EXP" ? "EXP" : one(t));

/* ── Year tables ─────────────────────────────────────────────────── */

const TABLE_W = RIGHT - M;
const WIDTHS = [37.6, 5.9, 5.9, 6.1, 5.9, 5.9, 5.9, 6.1, 7.6, 6.2, 6.9];
const EDGE = WIDTHS.reduce<number[]>(
  (a, w) => [...a, a[a.length - 1] + (w / 100) * TABLE_W],
  [M]
);
const mid = (i: number) => (EDGE[i] + EDGE[i + 1]) / 2;
const ROW = 21.4;
const HEAD = 24;

function yearHeading(s: Sheet, y: YearResult, continued: boolean) {
  const w = s.text(`Grade ${y.gradeLevel}`, M, s.y + 8, { size: 9.2, bold: true });
  s.text(
    `${shortYear(y.label)}${continued ? ", Continued" : ""}`,
    M + w + 7,
    s.y + 8,
    { size: 9.2 }
  );
  const gpa = two(y.gpa);
  let x = RIGHT;
  if (gpa) {
    x -= s.text(gpa, x, s.y + 8, { size: 8.4, bold: true, align: "right" }) + 4;
    x -=
      s.text(y.inProgress ? "GPA to Date" : "GPA", x, s.y + 8, {
        size: 8.4,
        align: "right",
        color: GRAY,
      }) + 14;
  }
  if (y.inProgress) {
    s.text("In Progress", x, s.y + 8, { size: 8.4, align: "right", color: GRAY });
  } else {
    x -=
      s.text(credit(y.creditsEarned ?? 0), x, s.y + 8, {
        size: 8.4,
        bold: true,
        align: "right",
      }) + 4;
    s.text("Credits Earned", x, s.y + 8, { size: 8.4, align: "right", color: GRAY });
  }
  s.y += 13.5;

  const top = s.y;
  s.rule(M, RIGHT, top, 0.7, INK);
  const group = (a: number, b: number, label: string) =>
    s.text(label, (EDGE[a] + EDGE[b]) / 2, top + 9.3, { size: 7, align: "center" });
  group(1, 4, "Semester 1");
  group(4, 8, "Semester 2");
  group(8, 11, "Year");
  const col = { size: 6.9, color: GRAY } as const;
  s.text("Course", M, top + 19.4, col);
  ["T1", "T2", "Grade", "T3", "T4", "T5", "Grade", "Final", "GPA", "Credit"].forEach(
    (label, i) => s.text(label, mid(i + 1), top + 19.4, { ...col, align: "center" })
  );
  s.rule(M, RIGHT, top + HEAD);
  s.y = top + HEAD;
}

function courseRow(s: Sheet, c: CourseResult) {
  const y = s.y;
  const nameMax = EDGE[1] - M - 8;
  const sub = [c.stateTitle, c.stateCode].filter(Boolean).join("   ");
  if (sub) {
    s.text(c.name, M, y + 9.3, { size: 8.1, bold: true, max: nameMax });
    s.text(sub, M, y + 17.2, { size: 6.6, color: GRAY, max: nameMax });
  } else {
    s.text(c.name, M, y + 13.4, { size: 8.1, bold: true, max: nameMax });
  }
  const base = y + 13.4;
  const cell = (i: number, v: string, o: { bold?: boolean; color?: typeof INK } = {}) =>
    s.text(v, mid(i), base, { size: 8, align: "center", ...o });
  const letter = { bold: true, color: BLUE };
  cell(1, term(c.terms[0]));
  cell(2, term(c.terms[1]));
  cell(3, c.semester1 ?? "", letter);
  cell(4, term(c.terms[2]));
  cell(5, term(c.terms[3]));
  cell(6, term(c.terms[4]));
  cell(7, c.semester2 ?? "", letter);
  cell(8, c.finalPercent === null ? "" : `${one(c.finalPercent)}%`, { bold: true });
  cell(9, two(c.gpa));
  cell(10, c.creditEarned === null ? "" : credit(c.creditEarned));
  s.rule(M, RIGHT, y + ROW, 0.4);
  s.y += ROW;
}

function yearBlock(s: Sheet, y: YearResult) {
  // Keep a year whole when it fits on a page of its own; only a very long
  // one is split, with its heading repeated.
  const full = 13.5 + HEAD + y.courses.length * ROW;
  s.room(Math.min(full, 13.5 + HEAD + ROW * 3));
  if (s.y + full > H - BOTTOM && full < H - BOTTOM - TOP) s.newPage();
  let top = s.y;
  const sides = () =>
    [1, 4, 8].forEach((i) => s.vrule(EDGE[i], top + 13.5, s.y));
  yearHeading(s, y, false);
  for (const c of y.courses) {
    if (s.y + ROW > H - BOTTOM) {
      sides();
      s.newPage();
      top = s.y;
      yearHeading(s, y, true);
    }
    courseRow(s, c);
  }
  sides();
  s.y += 13;
}

/* ── Page furniture ──────────────────────────────────────────────── */

function readLogo(): Uint8Array | null {
  for (const file of ["logo-print.jpg", "logo.jpg"]) {
    try {
      return readFileSync(join(process.cwd(), "public", file));
    } catch {
      // Try the next one; the header still reads without a mark.
    }
  }
  return null;
}

/** Page 1's header, with the document's title. */
function letterhead(s: Sheet, logo: PDFImage | null, subtitle: string) {
  let x = M;
  if (logo) {
    s.page.drawImage(logo, { x: M, y: H - 81, width: 44, height: 44 });
    x = M + 56;
  }
  s.text(SCHOOL.name, x, 51, { size: 12.5, bold: true });
  s.text(SCHOOL.address, x, 64, { color: GRAY });
  s.text(`${SCHOOL.phone}   ·   Accredited by Cognia`, x, 75, { color: GRAY });
  s.text("Official Transcript", RIGHT, 55, {
    size: 15.5,
    bold: true,
    color: BLUE,
    align: "right",
  });
  s.text(subtitle, RIGHT, 69, { color: GRAY, align: "right" });
  s.rule(M, RIGHT, 90, 1.2, BLUE);
}

/** The short header on every page after the first. */
function runningHeader(
  s: Sheet,
  logo: PDFImage | null,
  title: string,
  student: string
) {
  let x = M;
  if (logo) {
    s.page.drawImage(logo, { x: M, y: H - 55, width: 28, height: 28 });
    x = M + 37;
  }
  s.text(SCHOOL.name, x, 38.5, { size: 9.6, bold: true });
  s.text(`${SCHOOL.address}   ·   ${SCHOOL.phone}`, x, 50, {
    size: 7.2,
    color: GRAY,
  });
  s.text(title, RIGHT, 38.5, {
    size: 9.6,
    bold: true,
    color: BLUE,
    align: "right",
  });
  s.text(student, RIGHT, 50, { size: 7.2, color: GRAY, align: "right", max: 210 });
  s.rule(M, RIGHT, 62, 1, BLUE);
}

function footer(s: Sheet, page: number, total: number) {
  s.rule(M, RIGHT, H - 46);
  const o = { size: 6.9, color: GRAY };
  s.text(
    [SCHOOL.name, SCHOOL.address, SCHOOL.phone, SCHOOL.site].join("   ·   "),
    M,
    H - 34,
    o
  );
  s.text(`Page ${page} of ${total}`, RIGHT, H - 34, { ...o, align: "right" });
}

function studentLine(s: Sheet, student: TranscriptStudent, d: TranscriptData) {
  const entered = d.enteredDate
    ? new Date(`${d.enteredDate}T12:00:00Z`).toLocaleDateString("en-US", {
        month: "long",
        day: "numeric",
        year: "numeric",
        timeZone: "UTC",
      })
    : "";
  const facts: [string, string][] = [
    ["Date of Birth", student.dateOfBirth],
    ["Grade", student.gradeLevel],
    ["Entered SFA", entered],
    ["Expected Graduation", d.expectedGraduation],
  ];
  let x = RIGHT;
  for (const [label, value] of facts.reverse()) {
    if (!value) continue;
    const w = Math.max(
      widthOf(s.regular, safe(label), 6.9),
      widthOf(s.regular, safe(value), 8.2)
    );
    s.text(label, x - w, 103, { size: 6.9, color: GRAY });
    s.text(value, x - w, 115, { size: 8.2 });
    x -= w + 20;
  }
  s.text("Student", M, 103, { size: 6.9, color: GRAY });
  s.text(student.name, M, 115.5, { size: 11.5, bold: true, max: x - M });
  s.y = 129;
}

/* ── Closing section ────────────────────────────────────────────────── */

interface SmallTable {
  title: string;
  head?: string[];
  /** Where each column after the first sits, as a share of the width. */
  at: number[];
  align: Align;
  rows: string[][];
  boldFirst?: boolean;
  totalRow?: boolean;
}

const smallTableHeight = (t: SmallTable) =>
  13 + (t.head ? 13 : 0) + t.rows.length * 16;

function smallTable(s: Sheet, x: number, width: number, o: SmallTable) {
  s.text(o.title, x, s.y + 8, { size: 9.2, bold: true });
  s.y += 13;
  s.rule(x, x + width, s.y, 0.7, INK);
  const line = (
    cells: string[],
    y: number,
    st: { size?: number; bold?: boolean; color?: typeof INK }
  ) => {
    s.text(cells[0], x, y, {
      ...st,
      bold: st.bold || (o.boldFirst && !st.color),
      max: width * o.at[0] - 6,
    });
    cells.slice(1).forEach((v, i) =>
      s.text(v, x + width * o.at[i + 1], y, { ...st, align: o.align })
    );
  };
  if (o.head) {
    line(o.head, s.y + 9, { size: 6.9, color: GRAY });
    s.y += 13;
    s.rule(x, x + width, s.y);
  }
  o.rows.forEach((r, i) => {
    const total = o.totalRow && i === o.rows.length - 1;
    if (total) s.rule(x, x + width, s.y, 0.7, INK);
    line(r, s.y + 11.2, { size: 8, bold: total });
    s.y += 16;
    if (!total) s.rule(x, x + width, s.y, 0.4);
  });
}

const scaleRange = (i: number) =>
  i === 0
    ? "97–100%"
    : `${GRADE_SCALE[i].min}–${one(GRADE_SCALE[i - 1].min - 0.1)}%`;

const SIGN_H = 104;

/**
 * One block at the foot of the last transcript page, so a signature is always
 * in the same place. The name and title are printed; the signature and the
 * date are left to be written by hand.
 */
function signatureBlock(s: Sheet, signer: Signer) {
  const top = H - BOTTOM - SIGN_H;
  const pad = 14;
  s.page.drawRectangle({
    x: M,
    y: H - top - SIGN_H,
    width: TABLE_W,
    height: SIGN_H,
    borderWidth: 0.8,
    borderColor: INK,
  });
  s.text("Certification", M + pad, top + 17, { size: 9.2, bold: true });
  s.text(
    "Official only when signed by a SailFuture Academy school official.",
    RIGHT - pad,
    top + 17,
    { size: 7.4, color: GRAY, align: "right" }
  );
  const line = top + 71;
  const date = RIGHT - pad - 136;
  const signed = date - 24 - (M + pad);
  s.rule(M + pad, M + pad + signed, line, 0.8, INK);
  s.rule(date, RIGHT - pad, line, 0.8, INK);
  s.text(signer.name, M + pad, line + 12, { size: 8.8, bold: true, max: signed });
  s.text(`${signer.title}, ${SCHOOL.name}`, M + pad, line + 22.5, {
    size: 7.4,
    color: GRAY,
    max: signed,
  });
  s.text("Date Signed", date, line + 12, { size: 7.4, color: GRAY });
}

function closing(
  s: Sheet,
  d: TranscriptData,
  result: TranscriptResult,
  signer: Signer,
  /** Page the scans start on; null when none are attached. */
  scanPage: number | null
) {
  const colW = (TABLE_W - 30) / 2;
  const transfer = d.transferCredits
    ? [[
        `Transfer Credit${scanPage ? `, Page ${scanPage}` : ""}`,
        credit(d.transferCredits),
        "–",
      ]]
    : [];
  const left: SmallTable[] = [
    {
      title: "Credits and GPA",
      head: ["Year", "Credits", "GPA"],
      at: [0.62, 0.72, 0.91],
      align: "center",
      totalRow: true,
      rows: [
        ...transfer,
        ...result.years.map((y) => [
          `Grade ${y.gradeLevel}, ${shortYear(y.label)}${y.inProgress ? ", to Date" : ""}`,
          y.creditsEarned === null ? "–" : credit(y.creditsEarned),
          two(y.gpa) || "–",
        ]),
        ["Cumulative", credit(result.totalCredits), two(result.cumulativeGpa) || "–"],
      ],
    },
  ];
  if (d.requirements.length) {
    left.push({
      title: "Graduation Requirements",
      at: [0.72, 1],
      align: "right",
      rows: d.requirements.map((r) => [r.label, r.status]),
    });
  }
  const scale: SmallTable = {
    title: "Grading Scale",
    head: ["Grade", "Percentage", "Grade Points"],
    at: [0.3, 0.48, 0.84],
    align: "center",
    boldFirst: true,
    rows: GRADE_SCALE.map((g, i) => [g.letter, scaleRange(i), one(g.points)]),
  };

  const exp = d.years.some((y) => y.courses.some((c) => c.terms.includes("EXP")));
  const size = 7.6;
  const notes = [
    "The school year has five terms. Semester 1 is Terms 1 and 2, and Semester 2 is Terms 3, 4 and 5. A semester grade is the average of its terms, and Final is the average of the year’s terms.",
    `A course earns its credit when its final grade is not an F.${exp ? " EXP marks a term spent on the sailing expedition, which has its own line." : ""}`,
    `GPA averages the grade points of every SFA term grade.${
      d.transferCredits
        ? ` Transfer credits come from ${d.transferSchool || "the earlier school"}${scanPage ? ", whose transcript is attached at the end" : ""}. Those grades are not counted in the GPA.`
        : ""
    }`,
  ].map((n) => s.wrap(n, TABLE_W, size));

  const tables = Math.max(
    left.reduce((h, t) => h + smallTableHeight(t), (left.length - 1) * 15),
    smallTableHeight(scale)
  );
  const reading = 20 + notes.reduce((h, n) => h + n.length * 10.6 + 2.5, 0);

  // Everything here stays together, on the last year's page when it fits. A
  // very long record lets the notes move on with the signature, which never
  // stands on a page alone.
  s.room(tables + 18 + reading + SIGN_H);
  const top = s.y;
  for (const t of left) {
    if (s.y > top) s.y += 15;
    smallTable(s, M, colW, t);
  }
  s.y = top;
  smallTable(s, M + colW + 30, colW, scale);
  s.y = top + tables + 18;

  s.room(reading + SIGN_H);
  s.text("How to Read This Transcript", M, s.y + 8, { size: 9.2, bold: true });
  s.y += 20;
  for (const lines of notes) {
    for (const l of lines) {
      s.text(l, M, s.y, { size, color: GRAY });
      s.y += 10.6;
    }
    s.y += 2.5;
  }
  signatureBlock(s, signer);
}

/* ── Scans ───────────────────────────────────────────────────────── */

const starts = (b: Uint8Array, ...sig: number[]) => sig.every((v, i) => b[i] === v);

/** PDFs may carry a few bytes before their header. */
const isPdf = (b: Uint8Array) =>
  Buffer.from(b.subarray(0, 1024)).toString("latin1").includes("%PDF-");

/** The space between the header and the footer. */
const SCAN = { top: 72, w: TABLE_W, h: H - 72 - BOTTOM };

/**
 * Draw a page's stamps, typed fields and e-signatures into the page itself.
 * They live beside the page content in a PDF and are dropped when the page is
 * placed on another, which would quietly lose a school's signature.
 */
function flattenAnnotations(page: PDFPage) {
  const { context } = page.doc;
  const annots = page.node.Annots();
  if (!annots) return;
  const numbers = (a: PDFArray | undefined, fallback: number[]) =>
    a
      ? a.asArray().map((v) => {
          const n = context.lookup(v);
          return n instanceof PDFNumber ? n.asNumber() : 0;
        })
      : fallback;
  for (let i = 0; i < annots.size(); i++) {
    const annot = annots.lookupMaybe(i, PDFDict);
    const rectArray = annot?.lookupMaybe(PDFName.of("Rect"), PDFArray);
    const flags = annot?.lookupMaybe(PDFName.of("F"), PDFNumber)?.asNumber() ?? 0;
    // Hidden, or not for viewing.
    if (!annot || !rectArray || flags & 2 || flags & 32) continue;
    if (annot.lookup(PDFName.of("Subtype")) === PDFName.of("Popup")) continue;

    const ap = annot.lookupMaybe(PDFName.of("AP"), PDFDict);
    let ref = ap?.get(PDFName.of("N"));
    const states = ref && context.lookup(ref);
    if (states instanceof PDFDict) {
      const state = annot.lookup(PDFName.of("AS"));
      ref = state instanceof PDFName ? states.get(state) : undefined;
    }
    const form = ref && context.lookup(ref);
    if (!(ref instanceof PDFRef) || !(form instanceof PDFStream)) continue;

    // PDF 32000-1, 12.5.5: fit the appearance's box, after its own matrix,
    // onto the annotation's rectangle.
    const [x1, y1, x2, y2] = numbers(rectArray, []);
    const box = numbers(form.dict.lookupMaybe(PDFName.of("BBox"), PDFArray), [0, 0, 1, 1]);
    const m = numbers(
      form.dict.lookupMaybe(PDFName.of("Matrix"), PDFArray),
      [1, 0, 0, 1, 0, 0]
    );
    const corners = [
      [box[0], box[1]],
      [box[2], box[1]],
      [box[0], box[3]],
      [box[2], box[3]],
    ].map(([x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]);
    const left = Math.min(...corners.map((c) => c[0]));
    const low = Math.min(...corners.map((c) => c[1]));
    const wide = Math.max(...corners.map((c) => c[0])) - left;
    const tall = Math.max(...corners.map((c) => c[1])) - low;
    if (!wide || !tall) continue;
    const sx = Math.abs(x2 - x1) / wide;
    const sy = Math.abs(y2 - y1) / tall;

    const name = page.node.newXObject("SfaAnnot", ref);
    page.pushOperators(
      pushGraphicsState(),
      concatTransformationMatrix(
        sx,
        0,
        0,
        sy,
        Math.min(x1, x2) - left * sx,
        Math.min(y1, y2) - low * sy
      ),
      drawObject(name),
      popGraphicsState()
    );
  }
}

async function addPdfPage(s: Sheet, src: PDFPage) {
  flattenAnnotations(src);
  const box = src.getCropBox();
  const turn = ((src.getRotation().angle % 360) + 360) % 360;
  const embedded = await s.doc.embedPage(src, {
    left: box.x,
    bottom: box.y,
    right: box.x + box.width,
    top: box.y + box.height,
  });
  const sideways = turn === 90 || turn === 270;
  const w = sideways ? box.height : box.width;
  const h = sideways ? box.width : box.height;
  const k = Math.min(SCAN.w / w, SCAN.h / h, 1);
  const x = (W - w * k) / 2;
  const y = H - SCAN.top - h * k;
  s.newPage();
  s.page.drawPage(embedded, {
    // The page's Rotate turns it clockwise on screen; placing it here has to
    // do the turning, from whichever corner keeps it in the box.
    x: turn === 180 || turn === 270 ? x + w * k : x,
    y: turn === 90 || turn === 180 ? y + h * k : y,
    width: box.width * k,
    height: box.height * k,
    rotate: degrees(-turn),
  });
}

async function addScan(s: Sheet, scan: TranscriptScan) {
  const b = scan.bytes;
  if (isPdf(b)) {
    try {
      const src = await PDFDocument.load(b);
      for (const page of src.getPages()) await addPdfPage(s, page);
    } catch {
      throw new TranscriptScanError(
        `“${scan.name}” is locked or damaged, so it can't be added. Upload an unlocked copy to the student's profile.`
      );
    }
    return;
  }
  const jpg = starts(b, 0xff, 0xd8, 0xff);
  const png = starts(b, 0x89, 0x50, 0x4e, 0x47);
  if (!jpg && !png) {
    throw new TranscriptScanError(
      `“${scan.name}” isn't a PDF, JPG or PNG, so it can't be added. Upload it again in one of those.`
    );
  }
  const img = await (jpg ? s.doc.embedJpg(b) : s.doc.embedPng(b)).catch(() => {
    throw new TranscriptScanError(
      `“${scan.name}” is damaged, so it can't be added. Upload it again.`
    );
  });
  const k = Math.min(SCAN.w / img.width, SCAN.h / img.height);
  s.newPage();
  s.page.drawImage(img, {
    x: (W - img.width * k) / 2,
    y: H - SCAN.top - img.height * k,
    width: img.width * k,
    height: img.height * k,
  });
}

/* ── The document ────────────────────────────────────────────────── */

export interface TranscriptPdfInput {
  student: TranscriptStudent;
  data: TranscriptData;
  scans: readonly TranscriptScan[];
  signer: Signer;
  /** False prints "Preview" in place of the print date. */
  official: boolean;
  printedOn: Date;
}

export const generateTranscriptPdf = (
  input: TranscriptPdfInput
): Promise<Uint8Array> => draw(input, 3);

async function draw(
  input: TranscriptPdfInput,
  scanPage: number
): Promise<Uint8Array> {
  const { student, data, scans, signer, official, printedOn } = input;
  const doc = await PDFDocument.create();
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  doc.setTitle(`${safe(student.name)} - Official Transcript`);
  doc.setAuthor("SailFuture Academy");

  const result = gradeSaved(data);

  const s = new Sheet(doc, regular, bold);
  const date = printedOn.toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "America/New_York",
  });
  const logoFile = readLogo();
  const logo = logoFile ? await doc.embedJpg(logoFile) : null;
  letterhead(s, logo, official ? `Printed ${date}` : "Preview, Not for Release");
  studentLine(s, student, data);
  for (const y of result.years) yearBlock(s, y);

  closing(s, data, result, signer, scans.length ? scanPage : null);
  const own = doc.getPageCount();
  // The closing section names the page the scans start on, which is only known
  // once it is drawn. Draw again when the guess was off.
  if (scans.length && own + 1 !== scanPage) return draw(input, own + 1);
  for (const scan of scans) await addScan(s, scan);

  const pages = doc.getPages();
  pages.forEach((page, i) => {
    s.page = page;
    if (i > 0) {
      runningHeader(
        s,
        logo,
        i < own ? "Official Transcript" : "Earlier School Transcript",
        student.name
      );
    }
    footer(s, i + 1, pages.length);
  });
  return doc.save();
}
