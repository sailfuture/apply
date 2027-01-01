import { catalogForToddle, COURSE_CATALOG, newCourse } from "./catalog";
import type { TranscriptCourse, TranscriptYear } from "./schema";

/** A row of `toddle_term_grades`, as the Transcripts endpoint returns it. */
export interface ToddleGradeRow {
  teacher_course_title?: string | null;
  course_name?: string | null;
  grading_period_label?: string | null;
  grading_period_type?: string | null;
  score?: number | string | null;
}

const catalogOrder = (name: string) => {
  const i = COURSE_CATALOG.findIndex((x) => x.name === name);
  return i < 0 ? COURSE_CATALOG.length : i;
};

/**
 * This year's Toddle scores as transcript courses. Only the five terms are
 * read: Toddle's Semester and Final figures pool every assignment and don't
 * match the average of the terms, which is what a transcript prints.
 */
export function coursesFromToddle(
  rows: readonly ToddleGradeRow[]
): TranscriptCourse[] {
  const byName = new Map<string, TranscriptCourse>();
  for (const row of rows) {
    const term = /^\s*t(?:erm)?\s*([1-5])\s*$/i.exec(
      row.grading_period_label ?? ""
    );
    const score =
      row.score === null || row.score === undefined || row.score === ""
        ? NaN
        : Number(row.score);
    if (!term || !Number.isFinite(score)) continue;
    const title = (row.teacher_course_title || row.course_name || "")
      .replace(/\s+(North|South|East|West)\s*$/i, "")
      .trim();
    if (!title || /^test\b/i.test(title)) continue;
    const entry = catalogForToddle(title);
    const name = entry?.name ?? title;
    let course = byName.get(name);
    if (!course) {
      // A class Toddle has and the catalog doesn't (Hospitality) comes in
      // with no state course and no credit, for staff to fill in.
      course = { ...newCourse(entry), name, credits: entry?.credits ?? 0 };
      byName.set(name, course);
    }
    course.terms[Number(term[1]) - 1] = score;
  }
  return [...byName.values()].sort(
    (a, b) => catalogOrder(a.name) - catalogOrder(b.name)
  );
}

/**
 * Bring fresh Toddle scores into a year staff may already have worked on:
 * scores are replaced, and names, state courses, credits, EXP terms and
 * courses Toddle doesn't know are kept.
 */
export function mergeThisYear(
  saved: TranscriptYear | undefined,
  fresh: readonly TranscriptCourse[],
  year: { schoolYear: string; gradeLevel: string }
): TranscriptYear {
  const courses = (saved?.courses ?? []).map((x) => ({
    ...x,
    terms: [...x.terms],
  }));
  for (const f of fresh) {
    const have = courses.find(
      (x) => x.name.toLowerCase() === f.name.toLowerCase()
    );
    if (!have) {
      courses.push({ ...f, terms: [...f.terms] });
      continue;
    }
    f.terms.forEach((score, i) => {
      if (score !== null) have.terms[i] = score;
    });
  }
  return {
    gradeLevel: saved?.gradeLevel || year.gradeLevel,
    schoolYear: year.schoolYear,
    inProgress: saved?.inProgress ?? true,
    courses,
  };
}
