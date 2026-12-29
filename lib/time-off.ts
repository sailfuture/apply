/**
 * Staff time off — the rules behind Operations → Staff Time Off. Pure
 * date math and types: imported by the page and by the routes, which
 * run the same functions so the server refuses exactly what the page
 * greys out.
 *
 * Two programs, decided by a person's POSITION (lib/faculty-apps.ts):
 *
 *   SENIOR TEACHERS get `TIME_OFF_ALLOTMENT_DAYS` days off per school
 *   year, and may only take them on break days: weekdays the school
 *   calendar marks as Break (the breaks between terms and Thanksgiving
 *   week), plus the summer weeks between the last day of this year and
 *   the first day of the next. The days are budgeted per break: one
 *   week for each break and three for the summer (`poolUsage`).
 *   Thanksgiving days come out of the winter break's week. A holiday inside a break is already a
 *   day off for everyone, so it is shown but can't be taken and never
 *   uses up a day.
 *
 *   AMERICORPS members keep a flex-time bank: hours earned by working
 *   beyond their schedule (an evening or weekend event) and hours used
 *   as time off. The balance is earned minus used, per school year.
 *
 * Dates are "YYYY-MM-DD" strings throughout and all arithmetic is done
 * in UTC, so a day never shifts with the reader's timezone.
 */

/** Days a Senior Educator may take off in one school year (7 weeks). */
export const TIME_OFF_ALLOTMENT_DAYS = 35;

/** How those 35 days are budgeted: one week per break, three weeks for
 *  the summer. Unused days don't move to another break. */
export const BREAK_LIMIT_DAYS = 5;
export const SUMMER_LIMIT_DAYS = 15;

// ── Rows as Xano stores them ─────────────────────────────────────────

/** `staff_time_off` — one row per person per day taken. */
export interface StaffTimeOffRow {
  id: number;
  created_at: number;
  /** `teachers.id` in the school-operations workspace (a uuid). */
  teachers_id: string;
  registration_school_years_id: number;
  /** YYYY-MM-DD. */
  date: string;
  /** Name of the admin who checked the day. */
  created_by: string;
}

export type StaffTimeOffInput = Omit<StaffTimeOffRow, "id" | "created_at">;

export const FLEX_KINDS = ["earned", "used"] as const;
export type FlexKind = (typeof FLEX_KINDS)[number];

export function isFlexKind(value: unknown): value is FlexKind {
  return (FLEX_KINDS as readonly string[]).includes(value as string);
}

/** `staff_flex_time` — one row per entry in a person's hours bank. */
export interface StaffFlexRow {
  id: number;
  created_at: number;
  teachers_id: string;
  registration_school_years_id: number;
  /** The day the hours were worked or taken, YYYY-MM-DD. */
  date: string;
  /** "earned" adds to the bank, "used" takes from it. */
  kind: string;
  /** Always positive; `kind` carries the direction. */
  hours: number;
  note: string;
  created_by: string;
}

export type StaffFlexInput = Omit<StaffFlexRow, "id" | "created_at">;

/** Longest single entry, and the step hours are entered in. */
export const FLEX_MAX_HOURS = 24;
export const FLEX_HOUR_STEP = 0.25;

/** A typed hours value → a clean quarter-hour number, or null when it
 *  isn't a usable amount. */
export function parseFlexHours(value: unknown): number | null {
  const n = typeof value === "number" ? value : Number(String(value ?? "").trim());
  if (!Number.isFinite(n) || n <= 0 || n > FLEX_MAX_HOURS) return null;
  const rounded = Math.round(n / FLEX_HOUR_STEP) * FLEX_HOUR_STEP;
  return rounded > 0 ? rounded : null;
}

export interface FlexTotals {
  earned: number;
  used: number;
  balance: number;
}

export function flexTotals(
  rows: Array<Pick<StaffFlexRow, "kind" | "hours">>
): FlexTotals {
  let earned = 0;
  let used = 0;
  for (const r of rows) {
    const hours = Number(r.hours) || 0;
    if (r.kind === "used") used += hours;
    else earned += hours;
  }
  return { earned, used, balance: earned - used };
}

/** 7.5 → "7.5", 8 → "8", 0.25 → "0.25". */
export function formatHours(hours: number): string {
  return String(Math.round(hours * 100) / 100);
}

export const FLEX_NOTE_MAX = 300;

/** The editable fields of a flex entry, validated. A string is the
 *  error to show. */
export function parseFlexFields(body: Record<string, unknown>):
  | { date: string; kind: FlexKind; hours: number; note: string }
  | string {
  if (!isIsoDate(body.date)) return "Pick a date.";
  if (!isFlexKind(body.kind)) return "Choose earned or used.";
  const hours = parseFlexHours(body.hours);
  if (hours === null) return `Enter the hours, up to ${FLEX_MAX_HOURS}.`;
  const note = typeof body.note === "string" ? body.note.trim() : "";
  if (note.length > FLEX_NOTE_MAX) return "The note is too long.";
  return { date: body.date, kind: body.kind, hours, note };
}

// ── Date helpers ─────────────────────────────────────────────────────

const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !ISO_RE.test(value)) return false;
  return fromUtc(toUtc(value)) === value;
}

function toUtc(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  return Date.UTC(y, (m ?? 1) - 1, d ?? 1);
}

function fromUtc(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

const DAY_MS = 86_400_000;

function addDays(iso: string, n: number): string {
  return fromUtc(toUtc(iso) + n * DAY_MS);
}

/** 0 = Sunday … 6 = Saturday. */
function weekdayOf(iso: string): number {
  return new Date(toUtc(iso)).getUTCDay();
}

function isWeekday(iso: string): boolean {
  const d = weekdayOf(iso);
  return d >= 1 && d <= 5;
}

function mondayOf(iso: string): string {
  return addDays(iso, 1 - weekdayOf(iso));
}

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** "2026-10-12" → "Oct 12". */
export function shortDay(iso: string): string {
  const [, m, d] = iso.split("-").map(Number);
  return `${MONTHS[(m ?? 1) - 1].slice(0, 3)} ${d}`;
}

// ── Break days ───────────────────────────────────────────────────────

export interface BreakDay {
  date: string;
  /** A holiday inside the break: off for everyone, so it can't be
   *  taken and doesn't count. */
  holiday: boolean;
}

/** One Monday–Friday row. A slot is null when that weekday isn't part
 *  of the break (school is in session, or it falls outside the year). */
export interface BreakWeek {
  monday: string;
  days: Array<BreakDay | null>;
}

export interface BreakBlock {
  /** Stable within a year: the block's first date. */
  key: string;
  label: string;
  kind: "break" | "summer";
  start: string;
  end: string;
  weeks: BreakWeek[];
  /** Days that can actually be taken (holidays excluded). */
  available: number;
  /** The budget this block's days come out of: the key of the block
   *  that owns it. Its own key, except Thanksgiving, which shares the
   *  winter break's week. */
  pool: string;
}

export interface BreakInput {
  /** First and last day of school for the year. */
  yearStart: string | null;
  yearEnd: string | null;
  /** First day of the following school year — closes the summer.
   *  null when no later year exists yet, which leaves summer out. */
  nextYearStart: string | null;
  /** The year's `school_calendar` rows. */
  days: Array<{ date: string; type: string; holiday?: boolean | null }>;
  /** The year's terms: the fallback when the year has no day rows. */
  terms: Array<{ start_date: string | null; end_date: string | null }>;
}

function blockLabel(start: string, kind: BreakBlock["kind"]): string {
  if (kind === "summer") return "Summer Break";
  const month = Number(start.split("-")[1]) - 1;
  if (month === 11) return "Winter Break";
  if (month === 10) return "Thanksgiving Break";
  return `${MONTHS[month]} Break`;
}

function toBlocks(
  byDate: Map<string, BreakDay>,
  kind: BreakBlock["kind"]
): BreakBlock[] {
  const dates = [...byDate.keys()].sort();
  const runs: string[][] = [];
  for (const date of dates) {
    const run = runs[runs.length - 1];
    // Friday → Monday is a 3-day step; anything longer is a new break.
    if (run && toUtc(date) - toUtc(run[run.length - 1]) <= 3 * DAY_MS) {
      run.push(date);
    } else {
      runs.push([date]);
    }
  }
  const blocks: BreakBlock[] = [];
  for (const run of runs) {
    const weeks: BreakWeek[] = [];
    for (const date of run) {
      const monday = mondayOf(date);
      let week = weeks[weeks.length - 1];
      if (!week || week.monday !== monday) {
        week = { monday, days: [null, null, null, null, null] };
        weeks.push(week);
      }
      week.days[weekdayOf(date) - 1] = byDate.get(date) ?? null;
    }
    // A week holding nothing but a holiday (Memorial Day, the Monday
    // after a break) has no day anyone could take, so it isn't shown.
    // That also drops a lone holiday mid-term (Labor Day) altogether.
    const usable = weeks.filter((w) => w.days.some((d) => d && !d.holiday));
    if (usable.length === 0) continue;
    const shown = usable.flatMap((w) => w.days).filter((d) => d !== null);
    blocks.push({
      key: shown[0].date,
      label: blockLabel(shown[0].date, kind),
      kind,
      start: shown[0].date,
      end: shown[shown.length - 1].date,
      weeks: usable,
      available: shown.filter((d) => !d.holiday).length,
      pool: shown[0].date,
    });
  }
  return blocks;
}

/**
 * The days a Senior Educator can take off in one school year, grouped
 * into breaks and laid out as Monday–Friday weeks.
 *
 * Break days come from the school calendar's day rows: a weekday typed
 * "Break" between the first and last day of school. A year whose
 * calendar hasn't been built yet falls back to the gaps between its
 * terms. Summer is every weekday after the last day of school and
 * before the next year's first day.
 */
export function buildBreakBlocks(input: BreakInput): BreakBlock[] {
  const { yearStart, yearEnd, nextYearStart } = input;
  const inYear = (date: string) =>
    (!yearStart || date >= yearStart) && (!yearEnd || date <= yearEnd);

  const breakDays = new Map<string, BreakDay>();
  const rows = input.days.filter((d) => isIsoDate(d.date) && inYear(d.date));
  if (rows.length > 0) {
    for (const row of rows) {
      if (row.type !== "Break" || !isWeekday(row.date)) continue;
      breakDays.set(row.date, { date: row.date, holiday: row.holiday === true });
    }
  } else {
    const terms = input.terms
      .filter(
        (t): t is { start_date: string; end_date: string } =>
          isIsoDate(t.start_date) && isIsoDate(t.end_date)
      )
      .sort((a, b) => a.start_date.localeCompare(b.start_date));
    for (let i = 0; i + 1 < terms.length; i++) {
      for (
        let date = addDays(terms[i].end_date, 1);
        date < terms[i + 1].start_date;
        date = addDays(date, 1)
      ) {
        if (isWeekday(date)) breakDays.set(date, { date, holiday: false });
      }
    }
  }

  const summerDays = new Map<string, BreakDay>();
  if (yearEnd && nextYearStart && nextYearStart > yearEnd) {
    // Guard against a typo'd year: a summer is never longer than this.
    const limit = addDays(yearEnd, 120);
    for (
      let date = addDays(yearEnd, 1);
      date < nextYearStart && date <= limit;
      date = addDays(date, 1)
    ) {
      if (isWeekday(date)) summerDays.set(date, { date, holiday: false });
    }
  }

  const breaks = toBlocks(breakDays, "break");
  breaks.forEach((block, i) => {
    const next = breaks[i + 1];
    if (isThanksgiving(block) && next) block.pool = next.pool;
  });
  return [...breaks, ...toBlocks(summerDays, "summer")];
}

/** November's break: a few days mid-term, not a break of its own. */
function isThanksgiving(block: BreakBlock): boolean {
  return block.kind === "break" && block.start.split("-")[1] === "11";
}

export interface PoolUsage {
  /** The break that owns the budget, e.g. "Winter Break". */
  label: string;
  limit: number;
  taken: number;
  /** Negative when more days are taken than the budget allows. */
  left: number;
}

/** Days taken and left in each break's budget, by `BreakBlock.pool`. */
export function poolUsage(
  blocks: BreakBlock[],
  taken: Set<string>
): Map<string, PoolUsage> {
  const out = new Map<string, PoolUsage>();
  for (const block of blocks) {
    if (block.key !== block.pool) continue;
    const limit = block.kind === "summer" ? SUMMER_LIMIT_DAYS : BREAK_LIMIT_DAYS;
    out.set(block.pool, { label: block.label, limit, taken: 0, left: limit });
  }
  for (const block of blocks) {
    const usage = out.get(block.pool);
    if (!usage) continue;
    for (const week of block.weeks) {
      for (const day of week.days) {
        if (day && !day.holiday && taken.has(day.date)) usage.taken += 1;
      }
    }
    usage.left = usage.limit - usage.taken;
  }
  return out;
}

/** Why adding `add` to `taken` would break a budget, or null when it
 *  fits. Only the breaks being added to are checked, so a break that is
 *  already over never blocks a day in another one. */
export function poolLimitError(
  blocks: BreakBlock[],
  taken: Set<string>,
  add: string[]
): string | null {
  const before = poolUsage(blocks, taken);
  const after = poolUsage(blocks, new Set([...taken, ...add]));
  for (const [pool, usage] of after) {
    if (usage.left >= 0 || usage.taken === before.get(pool)?.taken) continue;
    const left = Math.max(before.get(pool)?.left ?? 0, 0);
    return `${usage.label} allows ${usage.limit} days, and ${left} ${left === 1 ? "is" : "are"} left.`;
  }
  return null;
}

/** Every date in the blocks that can be taken. */
export function takeableDates(blocks: BreakBlock[]): Set<string> {
  const out = new Set<string>();
  for (const block of blocks) {
    for (const week of block.weeks) {
      for (const day of week.days) {
        if (day && !day.holiday) out.add(day.date);
      }
    }
  }
  return out;
}
