/**
 * The rules behind the SFA transcript: letters, GPA, semesters and credits.
 *
 * Pure functions with no imports, so the printed PDF, the on-screen view and
 * the tests all work from the same numbers.
 *
 * Where each rule comes from:
 *  - Letters: the plus/minus scale on the school's own transcripts. Cutoffs
 *    apply to the unrounded percentage (92.9 is an A-, 93 is an A).
 *  - GPA: grade points averaged over every term grade, not weighted by
 *    credits. This reproduces the GPA printed on signed 2026 transcripts.
 *  - Semesters: Terms 1 and 2, then Terms 3, 4 and 5 (Toddle's grouping).
 *  - Credit: any course whose final grade is not an F (Hunter, Jan 1, 2027).
 */

export const TERMS_PER_YEAR = 5;

/** A term's percentage, "EXP" for a term at sea, or null when not taken. */
export type TermGrade = number | "EXP" | null;

export interface ScaleStep {
  letter: string;
  /** Lowest percentage that earns the letter. */
  min: number;
  points: number;
}

export const GRADE_SCALE: readonly ScaleStep[] = [
  { letter: "A+", min: 97, points: 4.0 },
  { letter: "A", min: 93, points: 4.0 },
  { letter: "A-", min: 90, points: 3.7 },
  { letter: "B+", min: 87, points: 3.3 },
  { letter: "B", min: 83, points: 3.0 },
  { letter: "B-", min: 80, points: 2.7 },
  { letter: "C+", min: 77, points: 2.3 },
  { letter: "C", min: 73, points: 2.0 },
  { letter: "C-", min: 70, points: 1.7 },
  { letter: "D+", min: 67, points: 1.3 },
  { letter: "D", min: 63, points: 1.0 },
  { letter: "D-", min: 60, points: 0.7 },
  { letter: "F", min: 0, points: 0.0 },
];

/** Strips floating-point dust so an average of exactly 70 never reads 69.99. */
const tidy = (n: number) => Math.round(n * 1e6) / 1e6;

const mean = (values: number[]): number | null =>
  values.length ? tidy(values.reduce((a, b) => a + b, 0) / values.length) : null;

const scored = (terms: readonly TermGrade[]): number[] =>
  terms.filter((t): t is number => typeof t === "number" && Number.isFinite(t));

function stepFor(percent: number): ScaleStep {
  return (
    GRADE_SCALE.find((s) => percent >= s.min) ??
    GRADE_SCALE[GRADE_SCALE.length - 1]
  );
}

export const letterFor = (percent: number): string => stepFor(percent).letter;
export const pointsFor = (percent: number): number => stepFor(percent).points;

export interface CourseInput {
  /** Course name for the year, e.g. "Prototype Development". */
  name: string;
  stateTitle?: string;
  stateCode?: string;
  /** Credits the course is worth when it is not failed. */
  credits: number;
  /** Term 1 to Term 5; missing terms at the end may be left off. */
  terms: readonly TermGrade[];
}

export interface CourseResult extends CourseInput {
  terms: TermGrade[];
  semester1: string | null;
  semester2: string | null;
  /** Null while the year is in progress. */
  finalPercent: number | null;
  gpa: number | null;
  /** Null while the year is in progress. */
  creditEarned: number | null;
}

export function gradeCourse(
  course: CourseInput,
  inProgress = false
): CourseResult {
  const terms: TermGrade[] = Array.from(
    { length: TERMS_PER_YEAR },
    (_, i) => course.terms[i] ?? null
  );
  const s1 = mean(scored(terms.slice(0, 2)));
  const s2 = mean(scored(terms.slice(2)));
  const all = scored(terms);
  const final = mean(all);
  return {
    ...course,
    terms,
    semester1: s1 === null ? null : letterFor(s1),
    semester2: s2 === null ? null : letterFor(s2),
    finalPercent: inProgress ? null : final,
    gpa: mean(all.map(pointsFor)),
    creditEarned: inProgress
      ? null
      : final !== null && letterFor(final) !== "F"
        ? course.credits
        : 0,
  };
}

export interface YearInput {
  gradeLevel: string;
  /** e.g. "2025–26" */
  label: string;
  inProgress?: boolean;
  courses: readonly CourseInput[];
}

export interface YearResult extends Omit<YearInput, "courses"> {
  inProgress: boolean;
  courses: CourseResult[];
  /** Null while the year is in progress. */
  creditsEarned: number | null;
  gpa: number | null;
}

export interface TranscriptResult {
  years: YearResult[];
  transferCredits: number;
  /** SFA credits earned plus transfer credits. */
  totalCredits: number;
  /** Every SFA term grade to date; transfer grades are never counted. */
  cumulativeGpa: number | null;
}

export function gradeTranscript(
  years: readonly YearInput[],
  transferCredits = 0
): TranscriptResult {
  const pointsOf = (ys: readonly YearInput[]) =>
    ys.flatMap((y) => y.courses.flatMap((c) => scored(c.terms).map(pointsFor)));

  const results = years.map((y): YearResult => {
    const inProgress = y.inProgress === true;
    const courses = y.courses.map((c) => gradeCourse(c, inProgress));
    return {
      ...y,
      inProgress,
      courses,
      creditsEarned: inProgress
        ? null
        : tidy(courses.reduce((n, c) => n + (c.creditEarned ?? 0), 0)),
      gpa: mean(pointsOf([y])),
    };
  });

  return {
    years: results,
    transferCredits,
    totalCredits: tidy(
      results.reduce((n, y) => n + (y.creditsEarned ?? 0), transferCredits)
    ),
    cumulativeGpa: mean(pointsOf(years)),
  };
}
