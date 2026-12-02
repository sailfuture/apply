import { NextRequest, NextResponse } from "next/server";
import { handleAdminError, requireAdmin } from "@/lib/admin-auth";
import { positionHasFlexTime } from "@/lib/faculty-apps";
import { parseFlexFields, type StaffFlexRow } from "@/lib/time-off";
import { findActiveTeacher } from "@/lib/time-off-data";
import { xano } from "@/lib/xano";

/**
 * Flex-time bank entries (AmeriCorps).
 *
 *   POST { yearId, teacherId, date, kind, hours, note } — add an entry:
 *        hours "earned" by working beyond the schedule, or "used" as
 *        time off. The bank may go negative (time taken ahead of
 *        earning it); the page shows that rather than refusing it.
 *
 * Edits and deletes are at ./[id].
 */

export interface AdminFlexEntryResponse {
  entry: StaffFlexRow;
}

export async function POST(req: NextRequest) {
  try {
    const { admin } = await requireAdmin();
    const body = (await req.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Invalid body" }, { status: 400 });
    }
    const yearId = Number(body.yearId);
    if (!Number.isInteger(yearId) || yearId <= 0) {
      return NextResponse.json({ error: "yearId is required" }, { status: 400 });
    }
    const teacherId = typeof body.teacherId === "string" ? body.teacherId : "";
    const fields = parseFlexFields(body);
    if (typeof fields === "string") {
      return NextResponse.json({ error: fields }, { status: 400 });
    }

    const teacher = await findActiveTeacher(teacherId);
    if (!teacher) {
      return NextResponse.json(
        { error: "That staff member isn't active." },
        { status: 404 }
      );
    }
    if (!positionHasFlexTime(teacher.position)) {
      return NextResponse.json(
        {
          error:
            "Only AmeriCorps members keep a flex-time bank. Set their position on Faculty & Staff first.",
        },
        { status: 400 }
      );
    }

    const entry = await xano.staffFlexTime.create({
      teachers_id: teacherId,
      registration_school_years_id: yearId,
      ...fields,
      created_by: admin.name,
    });
    const res: AdminFlexEntryResponse = { entry };
    return NextResponse.json(res);
  } catch (err) {
    return handleAdminError(err);
  }
}
