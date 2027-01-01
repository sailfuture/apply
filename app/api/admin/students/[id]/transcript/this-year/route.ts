import { NextRequest, NextResponse } from "next/server";
import { handleAdminError, requireAdmin } from "@/lib/admin-auth";
import { studentIdFrom } from "@/lib/transcript/load";
import type { TranscriptCourse } from "@/lib/transcript/schema";
import { transcriptStore } from "@/lib/transcript/store";
import { coursesFromToddle } from "@/lib/transcript/this-year";
import { xano } from "@/lib/xano";

/** GET this school year's term grades from Toddle, as transcript courses.
 *  Nothing is saved: the page puts them in the draft for staff to check. */
export interface AdminTranscriptThisYearResponse {
  schoolYear: string;
  courses: TranscriptCourse[];
}

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireAdmin();
    const id = studentIdFrom((await params).id);
    if (!id) {
      return NextResponse.json({ error: "Invalid student id" }, { status: 400 });
    }
    const student = await xano.students.getById(id);
    const toddleId = student.toddle_student_id?.trim();
    if (!toddleId) {
      return NextResponse.json(
        { error: "This student isn't linked to Toddle yet." },
        { status: 409 }
      );
    }
    const year = await transcriptStore.thisYear(toddleId);
    return NextResponse.json(
      {
        schoolYear: year.school_year,
        courses: coursesFromToddle(year.grades),
      } satisfies AdminTranscriptThisYearResponse,
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (err) {
    return handleAdminError(err);
  }
}
