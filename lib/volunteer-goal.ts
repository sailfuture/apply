import {
  FULL_YEAR_PAYMENTS,
  planFirstMonthLabel,
  tuitionMonthsOf,
} from "@/lib/payment-plan";
import type {
  XanoApplication,
  XanoSchoolYear,
  XanoStudent,
} from "@/lib/xano";

/**
 * Each family's volunteer-hours goal for a school year.
 *
 * A family enrolled for the whole year owes 40 hours. A family that
 * joins part way through owes 3 hours for each month they're enrolled,
 * counted from their enrollment month, the same way tuition is
 * prorated (Hunter, 2026-12-07: "prorate from their enrollment month,
 * same way we bill tuition ... a mid-year family owes 3 x the months
 * they're enrolled"). A January start is 7 months, so 21 hours.
 *
 * The enrollment month is the start month set per student on the
 * Scholarship Determination card, read back from the application's
 * `tuition_total` exactly as billing does (`tuitionMonthsOf`). A
 * family's months are its EARLIEST-starting student's: the family is
 * enrolled from the first month any of its students attends. A family
 * with no start month saved yet reads as a full year, as its tuition
 * does.
 *
 * Pure and client-safe.
 */

/** A full year's goal. */
export const FULL_YEAR_VOLUNTEER_HOURS = 40;

/** Hours owed per enrolled month by a family that starts mid-year. */
export const VOLUNTEER_HOURS_PER_MONTH = 3;

/** The goal for a family enrolled `months` of the 12-month year:
 *  40 for a full year, else 3 per month. */
export function volunteerGoalForMonths(months: unknown): number {
  const m =
    typeof months === "number" && Number.isFinite(months)
      ? Math.min(Math.max(Math.round(months), 1), FULL_YEAR_PAYMENTS)
      : FULL_YEAR_PAYMENTS;
  return m >= FULL_YEAR_PAYMENTS
    ? FULL_YEAR_VOLUNTEER_HOURS
    : m * VOLUNTEER_HOURS_PER_MONTH;
}

export interface VolunteerGoal {
  /** Hours the family owes this year. */
  goal: number;
  /** Months of the year the family is enrolled (12 = full year). */
  months: number;
  /** "January 2027" for a mid-year family; null for a full year (or
   *  when the year has no billing start date to name the month). */
  startLabel: string | null;
}

export const FULL_YEAR_GOAL: VolunteerGoal = {
  goal: FULL_YEAR_VOLUNTEER_HOURS,
  months: FULL_YEAR_PAYMENTS,
  startLabel: null,
};

/** An id that Xano may hand back as a number, a string or an expanded
 *  relation object (`{ id: 60, ... }`). Local so this file stays
 *  client-safe (lib/xano.ts is server code). */
function idOf(v: unknown): number {
  const raw =
    v != null && typeof v === "object" ? (v as { id?: unknown }).id : v;
  const n = Number(raw);
  return Number.isFinite(n) ? n : 0;
}

function goalForMonths(
  months: number,
  billingStartDate: string | null | undefined
): VolunteerGoal {
  if (months >= FULL_YEAR_PAYMENTS) return FULL_YEAR_GOAL;
  return {
    goal: volunteerGoalForMonths(months),
    months,
    startLabel: planFirstMonthLabel(billingStartDate, months),
  };
}

/**
 * Every family's goal for one school year, keyed by family id. Only
 * the year's active applications count, and a student who has been
 * unenrolled (`isArchived`) is left out, the same rule the volunteer
 * family list uses. A family missing from the map owes a full year
 * (`goalFor` below falls back to it).
 */
export function familyVolunteerGoals(input: {
  yearId: number;
  year: Pick<XanoSchoolYear, "tuition" | "billing_start_date"> | null;
  applications: XanoApplication[];
  students: XanoStudent[];
}): Map<number, VolunteerGoal> {
  const { yearId, year } = input;
  const archived = new Set(
    input.students.filter((s) => s.isArchived === true).map((s) => s.id)
  );
  const monthsByFamily = new Map<number, number>();
  for (const a of input.applications) {
    if (idOf(a.registration_school_years_id) !== yearId) continue;
    if (a.isActive === false) continue;
    const fid = idOf(a.registration_families_id);
    const sid = idOf(a.registration_students_id);
    if (!fid || !sid || archived.has(sid)) continue;
    const months = tuitionMonthsOf(a.tuition_total, year?.tuition);
    monthsByFamily.set(fid, Math.max(monthsByFamily.get(fid) ?? 0, months));
  }
  const out = new Map<number, VolunteerGoal>();
  for (const [fid, months] of monthsByFamily) {
    out.set(fid, goalForMonths(months, year?.billing_start_date));
  }
  return out;
}

/** One family's goal from the map, a full year when it isn't there. */
export function goalFor(
  goals: Map<number, VolunteerGoal>,
  familyId: number
): VolunteerGoal {
  return goals.get(familyId) ?? FULL_YEAR_GOAL;
}

/**
 * The goal for a household that sits on several family records (the
 * recap email folds them into one): the longest enrollment among
 * them, so the household owes what its earliest-starting student's
 * family does.
 */
export function householdGoal(
  goals: Map<number, VolunteerGoal>,
  familyIds: number[]
): VolunteerGoal {
  let best: VolunteerGoal | null = null;
  for (const id of familyIds) {
    const g = goalFor(goals, id);
    if (!best || g.months > best.months) best = g;
  }
  return best ?? FULL_YEAR_GOAL;
}

/** "21 hours (3 a month from January 2027)" / "40 hours". */
export function describeVolunteerGoal(g: VolunteerGoal): string {
  if (g.months >= FULL_YEAR_PAYMENTS) return `${g.goal} hours`;
  const from = g.startLabel ? ` from ${g.startLabel}` : "";
  return `${g.goal} hours (${VOLUNTEER_HOURS_PER_MONTH} a month${from}, ${g.months} ${g.months === 1 ? "month" : "months"})`;
}
