import { NextRequest, NextResponse } from "next/server";
import { handleAdminError, requireAdmin } from "@/lib/admin-auth";
import {
  loadFaculty,
  toFacultyMember,
  updateTeacherProfile,
  type FacultyMember,
} from "@/lib/faculty";
import {
  connectToToddle,
  pushPhotoToToddle,
  type OutsideResult,
  type ToddleConnectOutcome,
} from "@/lib/faculty-sync";
import { fetchImageBytes } from "@/lib/student-photo";

/**
 * Connect a staff member to their Toddle account.
 *
 *   POST `{ "create": false }` — look for the Toddle staff account with
 *     this person's email and store its id on their row. Answers
 *     `not_found` when there is none, so the sheet can ask before
 *     creating one.
 *   POST `{ "create": true }` — same, but create the Toddle account
 *     when none exists.
 *
 * Once connected, a stored headshot is sent to Toddle straight away so
 * a photo uploaded before the account existed isn't left behind.
 */

export interface AdminFacultyToddleResponse {
  member: FacultyMember;
  outcome: ToddleConnectOutcome;
  /** Present when a stored headshot was sent after connecting. */
  photo?: OutsideResult;
}

export const maxDuration = 60;

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireAdmin();
    const { id } = await params;
    const body = (await req.json().catch(() => null)) as {
      create?: unknown;
    } | null;

    const { rows, crewNameById } = await loadFaculty();
    const row = rows.find((r) => String(r.id) === id);
    if (!row) {
      return NextResponse.json(
        { error: "That staff member doesn't exist." },
        { status: 404 }
      );
    }
    const before = toFacultyMember(row, crewNameById);
    if (before.toddleStaffId) {
      return NextResponse.json(
        { error: "Already connected to Toddle." },
        { status: 409 }
      );
    }
    if (!before.email) {
      return NextResponse.json(
        { error: "Add an email first: Toddle accounts are matched by email." },
        { status: 400 }
      );
    }
    if (body?.create === true && (!before.firstName || !before.lastName)) {
      return NextResponse.json(
        { error: "Toddle needs a first and last name to create an account." },
        { status: 400 }
      );
    }

    const outcome = await connectToToddle({
      firstName: before.firstName,
      lastName: before.lastName,
      email: before.email,
      gender: before.gender,
      create: body?.create === true,
    });
    if (outcome.status !== "linked" && outcome.status !== "created") {
      const res: AdminFacultyToddleResponse = { member: before, outcome };
      return NextResponse.json(res);
    }

    const staffId = outcome.toddleStaffId;
    const holder = rows.find(
      (r) => String(r.id) !== id && (r.teacherId ?? "").trim() === staffId
    );
    if (holder) {
      // Two rows on one Toddle id would fight over the name and email
      // every time Xano's staff sync runs.
      return NextResponse.json(
        {
          error: `That Toddle account is already connected to ${
            toFacultyMember(holder, crewNameById).name
          }.`,
        },
        { status: 409 }
      );
    }

    const saved = await updateTeacherProfile(id, { teacherId: staffId });
    const member = toFacultyMember(saved, crewNameById);

    let photo: OutsideResult | undefined;
    if (member.photoUrl) {
      try {
        const { buffer } = await fetchImageBytes(member.photoUrl);
        photo = await pushPhotoToToddle(staffId, buffer);
      } catch (err) {
        photo = {
          status: "failed",
          detail: err instanceof Error ? err.message : String(err),
        };
      }
    }

    const res: AdminFacultyToddleResponse = { member, outcome, photo };
    return NextResponse.json(res);
  } catch (err) {
    return handleAdminError(err);
  }
}
