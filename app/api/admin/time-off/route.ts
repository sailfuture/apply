import { NextRequest, NextResponse } from "next/server";
import { handleAdminError, requireAdmin } from "@/lib/admin-auth";
import { roleHasTimeOff } from "@/lib/faculty-apps";
import {
  isIsoDate,
  poolLimitError,
  takeableDates,
  TIME_OFF_ALLOTMENT_DAYS,
  type BreakBlock,
  type StaffFlexRow,
  type StaffTimeOffRow,
} from "@/lib/time-off";
import {
  findActiveTeacher,
  loadTimeOffSnapshot,
  loadTimeOffYear,
  type TimeOffPerson,
} from "@/lib/time-off-data";
import { xano } from "@/lib/xano";

/**
 * Staff Time Off for one school year.
 *
 *   GET  ?yearId=Y — the year's break days, the Senior Educators with
 *        the days each has taken, and the AmeriCorps Members with
 *        their flex-time entries. One payload for the whole page.
 *
 *   POST { yearId, teacherId, add: [dates], remove: [dates] } — check
 *        or uncheck days for one Senior Educator. A day can only be
 *        added when it is a takeable break day and the person stays
 *        within that break's budget and the year's allotment; removing
 *        is always allowed. Answers with the year's days off as they
 *        now stand.
 */

export interface AdminTimeOffResponse {
  yearName: string;
  /** Days each Senior Educator may take in the year. */
  allotment: number;
  blocks: BreakBlock[];
  /** False when no later school year exists yet, so summer days
   *  can't be offered. */
  hasSummer: boolean;
  seniorEducators: TimeOffPerson[];
  daysOff: StaffTimeOffRow[];
  flexStaff: TimeOffPerson[];
  flexEntries: StaffFlexRow[];
}

export interface AdminTimeOffUpdateResponse {
  daysOff: StaffTimeOffRow[];
}

function bad(error: string, status = 400) {
  return NextResponse.json({ error }, { status });
}

function parseYearId(value: unknown): number | null {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export async function GET(req: NextRequest) {
  try {
    await requireAdmin();
    const yearId = parseYearId(req.nextUrl.searchParams.get("yearId"));
    if (!yearId) return bad("yearId is required");

    const [year, snapshot] = await Promise.all([
      loadTimeOffYear(yearId),
      loadTimeOffSnapshot(yearId),
    ]);
    if (!year) return bad("That school year doesn't exist.", 404);

    const body: AdminTimeOffResponse = {
      yearName: year.name,
      allotment: TIME_OFF_ALLOTMENT_DAYS,
      blocks: year.blocks,
      hasSummer: year.hasSummer,
      ...snapshot,
    };
    return NextResponse.json(body);
  } catch (err) {
    return handleAdminError(err);
  }
}

function dateList(value: unknown): string[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 60) return null;
  if (!value.every(isIsoDate)) return null;
  return [...new Set(value as string[])];
}

export async function POST(req: NextRequest) {
  try {
    const { admin } = await requireAdmin();
    const body = (await req.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    if (!body || typeof body !== "object") return bad("Invalid body");

    const yearId = parseYearId(body.yearId);
    if (!yearId) return bad("yearId is required");
    const teacherId = typeof body.teacherId === "string" ? body.teacherId : "";
    if (!teacherId) return bad("teacherId is required");
    const add = dateList(body.add);
    const remove = dateList(body.remove);
    if (!add || !remove) return bad("Dates must be a list of YYYY-MM-DD days.");
    if (add.length === 0 && remove.length === 0) return bad("Nothing to change.");
    if (add.some((d) => remove.includes(d))) {
      return bad("A day can't be added and removed at once.");
    }

    const existing = await xano.staffTimeOff.getByYear(yearId);
    const mine = existing.filter((r) => r.teachers_id === teacherId);
    const taken = new Set(mine.map((r) => r.date));

    // Days already checked are skipped, so a repeated click is harmless.
    const toAdd = add.filter((d) => !taken.has(d));
    if (toAdd.length > 0) {
      const [teacher, year] = await Promise.all([
        findActiveTeacher(teacherId),
        loadTimeOffYear(yearId),
      ]);
      if (!year) return bad("That school year doesn't exist.", 404);
      if (!teacher) return bad("That staff member isn't active.", 404);
      if (!roleHasTimeOff(teacher.role)) {
        return bad(
          "Only Senior Educators take break-week time off. Set their role on Faculty & Staff first."
        );
      }
      const takeable = takeableDates(year.blocks);
      const outside = toAdd.filter((d) => !takeable.has(d));
      if (outside.length > 0) {
        return bad(
          "Time off can only be taken on break days. School days, weekends and holidays can't be checked."
        );
      }
      const after =
        [...taken].filter((d) => !remove.includes(d)).length + toAdd.length;
      if (after > TIME_OFF_ALLOTMENT_DAYS) {
        const left = TIME_OFF_ALLOTMENT_DAYS - taken.size;
        return bad(
          `That would be ${after} days. The allotment is ${TIME_OFF_ALLOTMENT_DAYS}, and ${Math.max(left, 0)} ${left === 1 ? "is" : "are"} left.`,
          409
        );
      }
      const kept = new Set([...taken].filter((d) => !remove.includes(d)));
      const overBreak = poolLimitError(year.blocks, kept, toAdd);
      if (overBreak) return bad(overBreak, 409);
    }

    // Removes first, so swapping days at the cap can't trip on itself.
    // Every row for the date goes, in case a day was ever stored twice.
    for (const row of mine.filter((r) => remove.includes(r.date))) {
      await xano.staffTimeOff.remove(row.id);
    }
    for (const date of toAdd) {
      await xano.staffTimeOff.create({
        teachers_id: teacherId,
        registration_school_years_id: yearId,
        date,
        created_by: admin.name,
      });
    }

    const daysOff = await xano.staffTimeOff.getByYear(yearId);
    daysOff.sort((a, b) => a.date.localeCompare(b.date));
    const res: AdminTimeOffUpdateResponse = { daysOff };
    return NextResponse.json(res);
  } catch (err) {
    return handleAdminError(err);
  }
}
