import { getFamilyAuth } from "@/lib/family-auth";
import { NextRequest, NextResponse } from "next/server";
import { toIdOrNull, xano } from "@/lib/xano";
import {
  FULL_YEAR_GOAL,
  familyVolunteerGoals,
  goalFor,
  type VolunteerGoal,
} from "@/lib/volunteer-goal";

export type VolunteerGoalResponse = VolunteerGoal;

/**
 * The signed-in parent's volunteer-hours goal for one school year.
 *
 *   GET /api/volunteer-hours/goal?yearId=Y → VolunteerGoal
 *
 * 40 hours for a full year; a family that joined mid-year owes 3 a
 * month from its enrollment month, the same months its tuition is
 * prorated over (lib/volunteer-goal.ts). If the family's applications
 * or the school year can't be read, the answer is the full-year goal,
 * which is what the page showed before goals were prorated.
 */
export async function GET(req: NextRequest) {
  const session = await getFamilyAuth();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const yearId = Number(req.nextUrl.searchParams.get("yearId"));
  if (!Number.isFinite(yearId) || yearId <= 0) {
    return NextResponse.json({ error: "yearId is required" }, { status: 400 });
  }

  const { familyId } = session;
  if (!familyId) {
    return NextResponse.json(FULL_YEAR_GOAL satisfies VolunteerGoalResponse);
  }

  const [yearR, appsR, studentsR] = await Promise.allSettled([
    xano.schoolYears.getById(yearId),
    xano.applications.getByFamilyId(familyId),
    xano.students.getByFamilyId(familyId),
  ]);
  if (yearR.status === "rejected" || appsR.status === "rejected") {
    console.error(
      "[/api/volunteer-hours/goal] couldn't read the year or applications:",
      yearR.status === "rejected" ? yearR.reason : "",
      appsR.status === "rejected" ? appsR.reason : ""
    );
    return NextResponse.json(FULL_YEAR_GOAL satisfies VolunteerGoalResponse);
  }

  // `students.getByFamilyId` leaves unenrolled students out, so an
  // application whose student isn't in it is an unenrolled student's.
  // When the students can't be read, every application counts.
  const activeStudentIds =
    studentsR.status === "fulfilled"
      ? new Set(studentsR.value.map((s) => s.id))
      : null;
  const applications = activeStudentIds
    ? appsR.value.filter((a) =>
        activeStudentIds.has(toIdOrNull(a.registration_students_id) ?? 0)
      )
    : appsR.value;

  const goals = familyVolunteerGoals({
    yearId,
    year: yearR.value,
    applications,
    students: [],
  });
  return NextResponse.json(
    goalFor(goals, familyId) satisfies VolunteerGoalResponse
  );
}
