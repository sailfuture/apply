/**
 * The printed SFA transcript, US Letter, portrait. It looks like the portal's
 * transcript page: white bordered cards on a light background, one card per
 * school year, one row per course. Then credits and GPA, graduation
 * requirements, the grading scale, how to read it, and the signature card at
 * the foot of the last page. Then the earlier schools' scanned transcripts
 * from the student's profile. Every page, scans included, carries the
 * school's header and footer; a scan is fitted between them so neither
 * covers it.
 *
 * The background is a panel inside the margins, not the whole sheet, so an
 * office printer doesn't leave a white edge around it.
 *
 * Headings and labels are in title case (school style). The only color is
 * the accent blue, on the letter grades.
 *
 * pdf-lib does both the drawing and the joining, so scans keep their quality.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import fontkit from "@pdf-lib/fontkit";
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
/** The light panel's edges; the header and footer line up with it. */
const PANEL = 32;
const EDGE_R = W - PANEL;
const PAD = 8;
/** The cards' edges. */
const M = PANEL + PAD;
const RIGHT = W - M;
const CARD_W = RIGHT - M;
/** Space inside a card. */
const IN = 9;
const GAP = 8;
/** Kept clear at the bottom: the footer, inside the half inch that some
 *  printers can't reach. */
const PANEL_END = H - 50;
const END = PANEL_END - PAD;
/** Where the panel starts on page 1, and under the short header. */
const FIRST = 84;
const NEXT = 62;

const SCHOOL = {
  name: "SailFuture Academy",
  address: "2154 27th Ave N, St. Petersburg, FL 33713",
  phone: "727-902-7641",
  site: "sailfutureacademy.org",
};

// The portal's own colors. Gray is a shade darker than on screen, so small
// print survives a photocopier.
const INK = rgb(0.047, 0.039, 0.035);
const GRAY = rgb(0.42, 0.39, 0.365);
const LINE = rgb(0.875, 0.87, 0.865);
const TINT = rgb(0.969, 0.976, 0.984);
const WHITE = rgb(1, 1, 1);
const BLUE = rgb(0.082, 0.365, 0.988);

type Weight = "regular" | "medium" | "semibold";
type Fonts = Record<Weight, PDFFont>;

const fontFile = (file: string) =>
  readFileSync(join(process.cwd(), "lib/transcript/fonts", file));

async function embedFonts(doc: PDFDocument): Promise<Fonts> {
  doc.registerFontkit(fontkit);
  const o = { subset: true };
  const [regular, medium, semibold] = await Promise.all([
    doc.embedFont(fontFile("Inter-Regular.ttf"), o),
    doc.embedFont(fontFile("Inter-Medium.ttf"), o),
    doc.embedFont(fontFile("Inter-SemiBold.ttf"), o),
  ]);
  return { regular, medium, semibold };
}

const charsets = new WeakMap<PDFFont, Set<number>>();
/** Text the font can draw: a letter it lacks becomes its plain form. */
function safe(font: PDFFont, value: string) {
  let known = charsets.get(font);
  if (!known) charsets.set(font, (known = new Set(font.getCharacterSet())));
  const has = (ch: string) => known.has(ch.codePointAt(0)!);
  return [...value.normalize("NFC")]
    .map((ch) => {
      if (/\s/.test(ch)) return " ";
      if (has(ch)) return ch;
      const base = ch.normalize("NFD")[0];
      return has(base) ? base : "?";
    })
    .join("");
}

type Align = "left" | "center" | "right";

interface TextStyle {
  size?: number;
  weight?: Weight;
  color?: typeof INK;
  align?: Align;
  /** Shrinks the text, down to half size, to stay this wide. */
  max?: number;
}

class Sheet {
  page!: PDFPage;
  /** Distance from the top of the page to the next thing drawn. */
  y = 0;

  constructor(
    readonly doc: PDFDocument,
    readonly fonts: Fonts
  ) {}

  newPage() {
    this.page = this.doc.addPage([W, H]);
  }

  /** A page with the light panel the cards sit on. */
  cardPage(top = NEXT) {
    this.newPage();
    this.box(PANEL, top, EDGE_R - PANEL, PANEL_END - top, 6, TINT, null);
    this.y = top + PAD;
  }

  /** Start a new page when `height` doesn't fit on this one. */
  room(height: number) {
    if (this.y + height > END) this.cardPage();
  }

  box(
    x: number,
    y: number,
    w: number,
    h: number,
    r: number,
    color: typeof INK,
    borderColor: typeof INK | null = LINE
  ) {
    // Corner curves as one Bézier each (0.5523 makes a quarter circle).
    const k = r * (1 - 0.5523);
    this.page.drawSvgPath(
      `M${r} 0H${w - r}C${w - k} 0 ${w} ${k} ${w} ${r}V${h - r}` +
        `C${w} ${h - k} ${w - k} ${h} ${w - r} ${h}H${r}` +
        `C${k} ${h} 0 ${h - k} 0 ${h - r}V${r}C0 ${k} ${k} 0 ${r} 0Z`,
      {
        x,
        y: H - y,
        color,
        ...(borderColor ? { borderColor, borderWidth: 0.75 } : {}),
      }
    );
  }

  /** A white card with its title bar. Leaves `y` under the bar. */
  card(x: number, w: number, height: number, title: string) {
    this.box(x, this.y, w, height, 6, WHITE);
    const tw = this.text(title, x + IN, this.y + 13.9, {
      size: 9.3,
      weight: "medium",
    });
    this.y += BAR;
    this.rule(x, x + w, this.y);
    return tw;
  }

  width(value: string, size: number, weight: Weight = "regular") {
    const font = this.fonts[weight];
    return font.widthOfTextAtSize(safe(font, value), size);
  }

  text(value: string, x: number, y: number, o: TextStyle = {}) {
    const font = this.fonts[o.weight ?? "regular"];
    const s = safe(font, value);
    if (!s) return 0;
    let size = o.size ?? 7.6;
    let w = font.widthOfTextAtSize(s, size);
    if (o.max && w > o.max) {
      size = Math.max(size * 0.5, (size * o.max) / w);
      w = font.widthOfTextAtSize(s, size);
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
    for (const word of value.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (line && this.width(next, size) > width) {
        lines.push(line);
        line = word;
      } else line = next;
    }
    return line ? [...lines, line] : lines;
  }

  rule(x1: number, x2: number, y: number, color = LINE) {
    this.page.drawLine({
      start: { x: x1, y: H - y },
      end: { x: x2, y: H - y },
      thickness: 0.6,
      color,
    });
  }

  vrule(x: number, y1: number, y2: number) {
    this.page.drawLine({
      start: { x, y: H - y1 },
      end: { x, y: H - y2 },
      thickness: 0.6,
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

/* ── Year cards ──────────────────────────────────────────────────── */

const WIDTHS = [39.1, 5.8, 5.8, 6, 5.8, 5.8, 5.8, 6, 7.3, 6.2, 6.4];
const EDGE = WIDTHS.reduce<number[]>(
  (a, w) => [...a, a[a.length - 1] + (w / 100) * CARD_W],
  [M]
);
const mid = (i: number) => (EDGE[i] + EDGE[i + 1]) / 2;
const BAR = 21;
const HEAD = 24;
const ROW = 22;
const yearHeight = (courses: number) => BAR + HEAD + courses * ROW;

/** A label and its value at the right of a card's title bar. */
function figure(s: Sheet, x: number, y: number, label: string, value: string) {
  let left = x;
  if (value) {
    left -=
      s.text(value, left, y, { size: 8, weight: "semibold", align: "right" }) + 3;
  }
  return (
    left - s.text(label, left, y, { size: 8, color: GRAY, align: "right" }) - 12
  );
}

/** One card: the whole year, or the part of it that fits on this page. */
function yearCard(
  s: Sheet,
  y: YearResult,
  courses: readonly CourseResult[],
  continued: boolean
) {
  const bar = s.y + 13.9;
  const w = s.card(M, CARD_W, yearHeight(courses.length), `Grade ${y.gradeLevel}`);
  s.text(
    `${shortYear(y.label)}${continued ? ", Continued" : ""}`,
    M + IN + w + 5,
    bar,
    { size: 9.3, color: GRAY }
  );
  let x = RIGHT - IN;
  const gpa = two(y.gpa);
  if (gpa) x = figure(s, x, bar, y.inProgress ? "GPA to Date" : "GPA", gpa);
  if (y.inProgress) figure(s, x, bar, "In Progress", "");
  else figure(s, x, bar, "Credits Earned", credit(y.creditsEarned ?? 0));

  const top = s.y;
  const group = (a: number, b: number, label: string) =>
    s.text(label, (EDGE[a] + EDGE[b]) / 2, top + 9.6, {
      size: 6.8,
      weight: "medium",
      align: "center",
    });
  group(1, 4, "Semester 1");
  group(4, 8, "Semester 2");
  group(8, 11, "Year");
  const col = { size: 6.7, color: GRAY } as const;
  s.text("Course", M + IN, top + 19.2, col);
  ["T1", "T2", "Grade", "T3", "T4", "T5", "Grade", "Final", "GPA", "Credit"].forEach(
    (label, i) => s.text(label, mid(i + 1), top + 19.2, { ...col, align: "center" })
  );
  s.y = top + HEAD;
  for (const c of courses) {
    s.rule(M, RIGHT, s.y);
    courseRow(s, c);
  }
  for (const i of [1, 4, 8]) s.vrule(EDGE[i], top, s.y);
  s.y += GAP;
}

function courseRow(s: Sheet, c: CourseResult) {
  const y = s.y;
  const max = EDGE[1] - M - IN - 5;
  const sub = [c.stateTitle, c.stateCode].filter(Boolean).join(" · ");
  s.text(c.name, M + IN, y + (sub ? 9.7 : 13.8), { size: 7.9, weight: "medium", max });
  if (sub) s.text(sub, M + IN, y + 17.9, { size: 6.5, color: GRAY, max });
  const cell = (i: number, v: string, o: TextStyle = {}) =>
    s.text(v, mid(i), y + 13.8, { size: 7.8, align: "center", ...o });
  const letter: TextStyle = { weight: "semibold", color: BLUE };
  cell(1, term(c.terms[0]));
  cell(2, term(c.terms[1]));
  cell(3, c.semester1 ?? "", letter);
  cell(4, term(c.terms[2]));
  cell(5, term(c.terms[3]));
  cell(6, term(c.terms[4]));
  cell(7, c.semester2 ?? "", letter);
  cell(8, c.finalPercent === null ? "" : `${one(c.finalPercent)}%`, {
    weight: "semibold",
  });
  cell(9, two(c.gpa));
  cell(10, c.creditEarned === null ? "" : credit(c.creditEarned));
  s.y += ROW;
}

function yearCards(s: Sheet, y: YearResult) {
  // A year stays whole when it fits on a page of its own; only a longer one
  // is split, with its heading repeated.
  const whole = yearHeight(y.courses.length);
  const fits = whole <= END - NEXT - PAD;
  s.room(fits ? whole : yearHeight(3));
  let rest = y.courses;
  do {
    if (rest !== y.courses) s.cardPage();
    const n = Math.floor((END - s.y - BAR - HEAD) / ROW);
    yearCard(s, y, rest.slice(0, n), rest !== y.courses);
    rest = rest.slice(n);
  } while (rest.length);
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
  let x = PANEL;
  if (logo) {
    s.page.drawImage(logo, { x: PANEL, y: H - 74, width: 44, height: 44 });
    x += 55;
  }
  s.text(SCHOOL.name, x, 44, { size: 12.5, weight: "semibold" });
  s.text(SCHOOL.address, x, 57, { color: GRAY });
  s.text(`${SCHOOL.phone} · Accredited by Cognia`, x, 68, { color: GRAY });
  s.text("Official Transcript", EDGE_R, 51, {
    size: 15,
    weight: "semibold",
    align: "right",
  });
  s.text(subtitle, EDGE_R, 64.5, { color: GRAY, align: "right" });
}

/** The short header on every page after the first. */
function runningHeader(
  s: Sheet,
  logo: PDFImage | null,
  title: string,
  student: string
) {
  let x = PANEL;
  if (logo) {
    s.page.drawImage(logo, { x: PANEL, y: H - 55, width: 28, height: 28 });
    x += 36;
  }
  s.text(SCHOOL.name, x, 38.5, { size: 9.3, weight: "semibold" });
  s.text(`${SCHOOL.address} · ${SCHOOL.phone}`, x, 50, { size: 7, color: GRAY });
  s.text(title, EDGE_R, 38.5, { size: 9.3, weight: "semibold", align: "right" });
  s.text(student, EDGE_R, 50, { size: 7, color: GRAY, align: "right", max: 210 });
}

function footer(s: Sheet, page: number, total: number) {
  const o = { size: 6.7, color: GRAY };
  s.text(
    [SCHOOL.name, SCHOOL.address, SCHOOL.phone, SCHOOL.site].join("  ·  "),
    PANEL,
    H - 35,
    o
  );
  s.text(`Page ${page} of ${total}`, EDGE_R, H - 35, { ...o, align: "right" });
}

/** Who it is, and the totals, in one strip like the portal's. */
function studentStrip(
  s: Sheet,
  student: TranscriptStudent,
  d: TranscriptData,
  result: TranscriptResult
) {
  const entered = d.enteredDate
    ? new Date(`${d.enteredDate}T12:00:00Z`).toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
        timeZone: "UTC",
      })
    : "";
  const facts: [string, string][] = [
    ["Grade", student.gradeLevel],
    ["Entered SFA", entered],
    ["Expected Graduation", d.expectedGraduation],
    ["Total Credits", credit(result.totalCredits)],
    ["Cumulative GPA", two(result.cumulativeGpa)],
  ];
  const top = s.y;
  s.box(M, top, CARD_W, 36, 6, WHITE);
  let x = RIGHT - IN;
  for (const [label, value] of facts.reverse()) {
    if (!value) continue;
    const w = Math.max(s.width(label, 6.7), s.width(value, 9.6, "semibold"));
    s.text(label, x - w, top + 14, { size: 6.7, color: GRAY });
    s.text(value, x - w, top + 26.5, { size: 9.6, weight: "semibold" });
    x -= w + 18;
  }
  const max = x - M - IN;
  s.text(student.name, M + IN, top + 16, { size: 11, weight: "semibold", max });
  if (student.dateOfBirth) {
    s.text(`Born ${student.dateOfBirth}`, M + IN, top + 27, { color: GRAY, max });
  }
  s.y = top + 36 + GAP;
}

/* ── Closing section ─────────────────────────────────────────────── */

interface SmallTable {
  title: string;
  head?: string[];
  /** Where each column after the first starts, as a share of the width. */
  at: number[];
  rows: string[][];
  boldFirst?: boolean;
  totalRow?: boolean;
}

const SMALL_HEAD = 15;
const SMALL_ROW = 15.5;
const smallTableHeight = (t: SmallTable) =>
  BAR + (t.head ? SMALL_HEAD : 0) + t.rows.length * SMALL_ROW;

/** With headings, columns are divided like the year cards. Without, it is a
 *  list with its value on the right. */
function smallTable(s: Sheet, x: number, width: number, t: SmallTable) {
  const end = s.y + smallTableHeight(t);
  s.card(x, width, smallTableHeight(t), t.title);
  const top = s.y;
  const edges = [...t.at, 1];
  const line = (cells: string[], y: number, o: TextStyle) => {
    s.text(cells[0], x + IN, y, {
      ...o,
      ...(t.boldFirst && !o.color ? { weight: "semibold" } : {}),
      max: width * t.at[0] - IN - 4,
    });
    cells.slice(1).forEach((v, i) =>
      t.head
        ? s.text(v, x + (width * (edges[i] + edges[i + 1])) / 2, y, {
            ...o,
            align: "center",
          })
        : s.text(v, x + width - IN, y, { ...o, color: GRAY, align: "right" })
    );
  };
  if (t.head) {
    line(t.head, s.y + 10, { size: 6.7, color: GRAY });
    s.y += SMALL_HEAD;
  }
  t.rows.forEach((r, i) => {
    if (i || t.head) s.rule(x, x + width, s.y);
    const total = t.totalRow && i === t.rows.length - 1;
    line(r, s.y + 10.6, { size: 7.7, ...(total ? { weight: "semibold" } : {}) });
    s.y += SMALL_ROW;
  });
  if (t.head) for (const a of t.at) s.vrule(x + width * a, top, end);
}

const scaleRange = (i: number) =>
  i === 0
    ? "97–100%"
    : `${GRADE_SCALE[i].min}–${one(GRADE_SCALE[i - 1].min - 0.1)}%`;

const SIGN_H = 96;

/**
 * One card at the foot of the last transcript page, so a signature is always
 * in the same place. The name and title are printed; the signature and the
 * date are left to be written by hand.
 */
function signatureCard(s: Sheet, signer: Signer) {
  const top = END - SIGN_H;
  s.y = top;
  s.card(M, CARD_W, SIGN_H, "Certification");
  s.text(
    "Official only when signed by a SailFuture Academy school official.",
    RIGHT - IN,
    top + 13.9,
    { size: 7.4, color: GRAY, align: "right" }
  );
  const line = top + 69;
  const date = RIGHT - IN - 136;
  const signed = date - 24 - (M + IN);
  s.rule(M + IN, M + IN + signed, line, INK);
  s.rule(date, RIGHT - IN, line, INK);
  s.text(signer.name, M + IN, line + 11.5, {
    size: 8.3,
    weight: "semibold",
    max: signed,
  });
  s.text(`${signer.title}, ${SCHOOL.name}`, M + IN, line + 21, {
    size: 7.2,
    color: GRAY,
    max: signed,
  });
  s.text("Date Signed", date, line + 11.5, { size: 7.2, color: GRAY });
}

function closing(
  s: Sheet,
  d: TranscriptData,
  result: TranscriptResult,
  signer: Signer,
  /** Page the scans start on; null when none are attached. */
  scanPage: number | null
) {
  const colW = (CARD_W - GAP) / 2;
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
      at: [0.56, 0.78],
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
      at: [0.74],
      rows: d.requirements.map((r) => [r.label, r.status]),
    });
  }
  const scale: SmallTable = {
    title: "Grading Scale",
    head: ["Grade", "Percentage", "Grade Points"],
    at: [0.24, 0.62],
    boldFirst: true,
    rows: GRADE_SCALE.map((g, i) => [g.letter, scaleRange(i), one(g.points)]),
  };

  const exp = d.years.some((y) => y.courses.some((c) => c.terms.includes("EXP")));
  const size = 7.3;
  const notes = [
    "The school year has five terms. Semester 1 is Terms 1 and 2, and Semester 2 is Terms 3, 4 and 5. A semester grade is the average of its terms, and Final is the average of the year’s terms.",
    `A course earns its credit when its final grade is not an F.${exp ? " EXP marks a term spent on the sailing expedition, which has its own line." : ""}`,
    `GPA averages the grade points of every SFA term grade.${
      d.transferCredits
        ? ` Transfer credits come from ${d.transferSchool || "the earlier school"}${scanPage ? ", whose transcript is attached at the end" : ""}. Those grades are not counted in the GPA.`
        : ""
    }`,
  ].map((n) => s.wrap(n, CARD_W - IN * 2, size));

  const tables = Math.max(
    left.reduce((h, t) => h + smallTableHeight(t), (left.length - 1) * GAP),
    smallTableHeight(scale)
  );
  const reading =
    BAR + 11 + notes.reduce((h, n) => h + n.length * 10.2 + 2.5, 0);

  // Everything here stays together, on the last year's page when it fits. A
  // very long record lets the notes move on with the signature, which never
  // stands on a page alone.
  s.room(tables + GAP + reading + GAP + SIGN_H);
  const top = s.y;
  for (const t of left) {
    smallTable(s, M, colW, t);
    s.y += GAP;
  }
  s.y = top;
  smallTable(s, M + colW + GAP, colW, scale);
  s.y = top + tables + GAP;

  s.room(reading + GAP + SIGN_H);
  s.card(M, CARD_W, reading, "How to Read This Transcript");
  s.y += 13;
  for (const lines of notes) {
    for (const l of lines) {
      s.text(l, M + IN, s.y, { size, color: GRAY });
      s.y += 10.2;
    }
    s.y += 2.5;
  }
  signatureCard(s, signer);
}

/* ── Scans ───────────────────────────────────────────────────────── */

const starts = (b: Uint8Array, ...sig: number[]) => sig.every((v, i) => b[i] === v);

/** PDFs may carry a few bytes before their header. */
const isPdf = (b: Uint8Array) =>
  Buffer.from(b.subarray(0, 1024)).toString("latin1").includes("%PDF-");

/** The space between the header and the footer. */
const SCAN = { top: 66, w: EDGE_R - PANEL, h: PANEL_END - 66 };

/** The same thin border the cards have, around a scan's edge. */
function frame(s: Sheet, x: number, y: number, w: number, h: number) {
  s.page.drawRectangle({
    x,
    y,
    width: w,
    height: h,
    borderColor: LINE,
    borderWidth: 0.75,
  });
}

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
  frame(s, x, y, w * k, h * k);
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
  const at = {
    x: (W - img.width * k) / 2,
    y: H - SCAN.top - img.height * k,
    width: img.width * k,
    height: img.height * k,
  };
  s.newPage();
  s.page.drawImage(img, at);
  frame(s, at.x, at.y, at.width, at.height);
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
  const fonts = await embedFonts(doc);
  doc.setTitle(`${student.name} - Official Transcript`);
  doc.setAuthor("SailFuture Academy");

  const result = gradeSaved(data);

  const s = new Sheet(doc, fonts);
  s.cardPage(FIRST);
  const date = printedOn.toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "America/New_York",
  });
  const logoFile = readLogo();
  const logo = logoFile ? await doc.embedJpg(logoFile) : null;
  letterhead(s, logo, official ? `Printed ${date}` : "Preview, Not for Release");
  studentStrip(s, student, data, result);
  for (const y of result.years) yearCards(s, y);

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
