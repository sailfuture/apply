import { NextRequest, NextResponse } from "next/server";
import { handleAdminError, requireAdmin } from "@/lib/admin-auth";
import {
  deleteTeacherHeadshot,
  loadFaculty,
  toFacultyMember,
  uploadTeacherHeadshot,
  type FacultyMember,
} from "@/lib/faculty";
import {
  pushPhotoToGoogle,
  pushPhotoToToddle,
  type OutsideResult,
} from "@/lib/faculty-sync";
import { fetchImageBytes } from "@/lib/student-photo";

/**
 * A staff member's headshot — one picture, three places.
 *
 *   POST (multipart, field `file`) — store it on the master list (Xano
 *     writes the same image to `headshot` for ID cards and `picture`
 *     for the crew wall), then set it as the person's Toddle profile
 *     photo and their Google account photo (Gmail, Meet, Calendar).
 *   POST (JSON `{ "action": "sync" }`) — re-send the stored headshot to
 *     Toddle and Google, for someone connected after the upload.
 *   DELETE — remove it from the master list and from Google. Toddle's
 *     API has no call to remove a profile image, so its copy stays.
 *
 * The master-list write is the one that must succeed. Toddle and
 * Google are reported, never thrown: the response says what reached
 * where, and the sheet shows it.
 */

export interface AdminFacultyPhotoResponse {
  member: FacultyMember;
  toddle: OutsideResult;
  google: OutsideResult;
}

/** The sheet compresses to a ~300 KB JPEG before sending; this cap is
 *  for a request that skipped that step. */
const MAX_BYTES = 5 * 1024 * 1024;
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

export const maxDuration = 60;

async function pushEverywhere(
  member: FacultyMember,
  image: Buffer
): Promise<Pick<AdminFacultyPhotoResponse, "toddle" | "google">> {
  const [toddle, google] = await Promise.all([
    pushPhotoToToddle(member.toddleStaffId, image),
    pushPhotoToGoogle(member.email, image),
  ]);
  return { toddle, google };
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireAdmin();
    const { id } = await params;
    const { rows, crewNameById } = await loadFaculty();
    const row = rows.find((r) => String(r.id) === id);
    if (!row) {
      return NextResponse.json(
        { error: "That staff member doesn't exist." },
        { status: 404 }
      );
    }

    const contentType = req.headers.get("content-type") ?? "";
    if (contentType.includes("application/json")) {
      const body = (await req.json().catch(() => null)) as {
        action?: unknown;
      } | null;
      if (body?.action !== "sync") {
        return NextResponse.json({ error: "Unknown action" }, { status: 400 });
      }
      const member = toFacultyMember(row, crewNameById);
      if (!member.photoUrl) {
        return NextResponse.json(
          { error: "There's no photo to send yet. Upload one first." },
          { status: 400 }
        );
      }
      const { buffer } = await fetchImageBytes(member.photoUrl);
      const res: AdminFacultyPhotoResponse = {
        member,
        ...(await pushEverywhere(member, buffer)),
      };
      return NextResponse.json(res);
    }

    const form = await req.formData();
    const file = form.get("file");
    if (!file || !(file instanceof Blob)) {
      return NextResponse.json({ error: "No photo provided" }, { status: 400 });
    }
    if (!IMAGE_TYPES.has(file.type)) {
      return NextResponse.json(
        { error: "The photo must be a JPEG, PNG or WebP image." },
        { status: 400 }
      );
    }
    if (file.size > MAX_BYTES) {
      return NextResponse.json(
        { error: "That photo is over 5 MB. Pick a smaller one." },
        { status: 400 }
      );
    }
    const buffer = Buffer.from(await file.arrayBuffer());
    const filename =
      file instanceof File && file.name ? file.name : "headshot.jpg";

    const saved = await uploadTeacherHeadshot(
      id,
      new Blob([buffer], { type: file.type }),
      filename
    );
    const member = toFacultyMember(saved, crewNameById);
    const res: AdminFacultyPhotoResponse = {
      member,
      ...(await pushEverywhere(member, buffer)),
    };
    return NextResponse.json(res);
  } catch (err) {
    return handleAdminError(err);
  }
}

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireAdmin();
    const { id } = await params;
    const { rows, crewNameById } = await loadFaculty();
    const row = rows.find((r) => String(r.id) === id);
    if (!row) {
      return NextResponse.json(
        { error: "That staff member doesn't exist." },
        { status: 404 }
      );
    }
    const saved = await deleteTeacherHeadshot(id);
    const member = toFacultyMember(saved, crewNameById);
    const res: AdminFacultyPhotoResponse = {
      member,
      toddle: {
        status: "skipped",
        detail: member.toddleStaffId
          ? "Toddle keeps its current photo: its API can't remove one."
          : "Not connected to Toddle.",
      },
      google: await pushPhotoToGoogle(member.email, null),
    };
    return NextResponse.json(res);
  } catch (err) {
    return handleAdminError(err);
  }
}
