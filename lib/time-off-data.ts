import { listTeachers, type XanoTeacher } from "@/lib/faculty";
import { roleHasFlexTime, roleHasTimeOff } from "@/lib/faculty-apps";
import {
  buildBreakBlocks,
  type BreakBlock,
  type StaffFlexRow,
  type StaffTimeOffRow,
} from "@/lib/time-off";
import { xano } from "@/lib/xano";

/**
 * Server-side reads for Staff Time Off (see lib/time-off.ts for the
 * rules). The routes under /api/admin/time-off call these after
 * `requireAdmin`.
 *
 * People come from the staff master list (school-operations
 * workspace); the calendar, the days taken and the flex entries live
 * in the registration workspace. Nothing joins them in Xano — a row
 * just carries the person's `teachers.id`.
 */

/** A person as the page lists them. */
export interface TimeOffPerson {
  id: string;
  name: string;
  photoUrl: string | null;
  /** The stored role; the program rules read it through
   *  `roleHasTimeOff` / `roleHasFlexTime`. */
  role: string;
  archived: boolean;
}

function toPerson(row: XanoTeacher): TimeOffPerson {
  const firstName = (row.firstName ?? "").trim();
  const lastName = (row.lastName ?? "").trim();
  const image = row.headshot?.url || row.picture?.url || null;
  return {
    id: String(row.id),
    name:
      `${firstName} ${lastName}`.trim() ||
      (row.email ?? "").trim() ||
      "Unnamed",
    photoUrl: image,
    role: (row.role ?? "").trim(),
    archived: row.isArchived === true,
  };
}

const byName = (a: TimeOffPerson, b: TimeOffPerson) =>
  a.name.localeCompare(b.name);

/**
 * Who belongs on a list: every active person with the role, plus
 * anyone who already has rows this year — so a day taken by someone
 * who has since been archived or changed role stays visible
 * instead of silently dropping out of the totals.
 */
export function peopleFor(
  teachers: XanoTeacher[],
  inProgram: (role: string) => boolean,
  idsWithRows: Set<string>
): TimeOffPerson[] {
  return teachers
    .map(toPerson)
    .filter(
      (p) => (!p.archived && inProgram(p.role)) || idsWithRows.has(p.id)
    )
    .sort(byName);
}

export interface TimeOffYear {
  id: number;
  name: string;
  blocks: BreakBlock[];
  /** False when no later school year exists, so summer can't be
   *  worked out yet. */
  hasSummer: boolean;
}

/** The year's break days. null when the year doesn't exist. */
export async function loadTimeOffYear(
  yearId: number
): Promise<TimeOffYear | null> {
  const [years, days, terms] = await Promise.all([
    xano.schoolYears.getAll(),
    xano.schoolCalendar.getByYear(yearId),
    xano.academicTerms.getByYear(yearId),
  ]);
  const year = years.find((y) => y.id === yearId);
  if (!year) return null;
  const end = year.end_date ?? "";
  // The year that starts soonest after this one ends.
  const nextYearStart =
    years
      .map((y) => y.start_date ?? "")
      .filter((start) => !!end && start > end)
      .sort()[0] ?? null;
  const blocks = buildBreakBlocks({
    yearStart: year.start_date,
    yearEnd: year.end_date,
    nextYearStart,
    days,
    terms,
  });
  return {
    id: year.id,
    name: year.year_name,
    blocks,
    hasSummer: blocks.some((b) => b.kind === "summer"),
  };
}

export interface TimeOffSnapshot {
  seniorEducators: TimeOffPerson[];
  daysOff: StaffTimeOffRow[];
  flexStaff: TimeOffPerson[];
  flexEntries: StaffFlexRow[];
}

/** Everyone in either program for the year, with their rows. */
export async function loadTimeOffSnapshot(
  yearId: number
): Promise<TimeOffSnapshot> {
  const [teachers, daysOff, flexEntries] = await Promise.all([
    listTeachers(),
    xano.staffTimeOff.getByYear(yearId),
    xano.staffFlexTime.getByYear(yearId),
  ]);
  daysOff.sort((a, b) => a.date.localeCompare(b.date));
  // Newest first: the bank reads like a statement.
  flexEntries.sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
  return {
    seniorEducators: peopleFor(
      teachers,
      roleHasTimeOff,
      new Set(daysOff.map((r) => r.teachers_id))
    ),
    daysOff,
    flexStaff: peopleFor(
      teachers,
      roleHasFlexTime,
      new Set(flexEntries.map((r) => r.teachers_id))
    ),
    flexEntries,
  };
}

/** One active staff member by id, or null. */
export async function findActiveTeacher(
  teacherId: string
): Promise<XanoTeacher | null> {
  const teachers = await listTeachers();
  return (
    teachers.find(
      (t) => String(t.id) === teacherId && t.isArchived !== true
    ) ?? null
  );
}
