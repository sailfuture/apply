import { NextRequest, NextResponse } from "next/server";
import {
  handleAdminError,
  invalidateAdminCache,
  requireAdmin,
} from "@/lib/admin-auth";
import {
  createTeacher,
  loadFaculty,
  toFacultyMember,
  updateTeacherProfile,
  type CrewOption,
  type FacultyMember,
} from "@/lib/faculty";
import { isStaffPosition, isStaffRole } from "@/lib/faculty-apps";
import { connectToToddle, type ToddleConnectOutcome } from "@/lib/faculty-sync";
import { isGoogleAdminConfigured } from "@/lib/google-admin";
import { isToddleConfigured } from "@/lib/toddle";

/**
 * Faculty & Staff — the staff master list (lib/faculty.ts).
 *
 *   GET  — every staff member (archived included) plus this year's
 *          crews. Reads Xano only: Toddle is never called on a page
 *          load (it rate-limits hard), so "connected to Toddle" is
 *          simply whether the row holds a Toddle staff id.
 *   POST — add a staff member, then connect them to Toddle: link the
 *          Toddle account that already uses their email, or create one
 *          when `createInToddle` is set and none does.
 */

export interface AdminFacultyResponse {
  staff: FacultyMember[];
  /** This year's crews — the ones a person can be assigned to. */
  crews: CrewOption[];
  /** The signed-in admin's own row, so the page can warn before an
   *  edit that would lock them out. */
  meId: string | null;
  toddleConfigured: boolean;
  googleConfigured: boolean;
}

export interface AdminFacultyCreateResponse {
  member: FacultyMember;
  toddle: ToddleConnectOutcome | { status: "failed"; detail: string };
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function GET() {
  try {
    const { admin } = await requireAdmin();
    const { rows, crewNameById, currentCrews } = await loadFaculty();
    const staff = rows
      .map((r) => toFacultyMember(r, crewNameById))
      .sort(
        (a, b) =>
          a.lastName.localeCompare(b.lastName) ||
          a.firstName.localeCompare(b.firstName)
      );
    const myEmail = admin.email.trim().toLowerCase();
    const body: AdminFacultyResponse = {
      staff,
      crews: currentCrews,
      meId: staff.find((s) => !s.archived && s.email === myEmail)?.id ?? null,
      toddleConfigured: isToddleConfigured(),
      googleConfigured: isGoogleAdminConfigured(),
    };
    return NextResponse.json(body);
  } catch (err) {
    return handleAdminError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    await requireAdmin();
    const body = (await req.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Invalid body" }, { status: 400 });
    }
    const firstName = typeof body.firstName === "string" ? body.firstName.trim() : "";
    const lastName = typeof body.lastName === "string" ? body.lastName.trim() : "";
    const email =
      typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const role = body.role;
    if (!firstName || !lastName) {
      return NextResponse.json(
        { error: "Enter a first and last name." },
        { status: 400 }
      );
    }
    if (!EMAIL_RE.test(email)) {
      return NextResponse.json(
        { error: "Enter a valid email address." },
        { status: 400 }
      );
    }
    if (!isStaffRole(role)) {
      return NextResponse.json({ error: "Pick a role." }, { status: 400 });
    }
    const position = body.position ?? "";
    if (position !== "" && !isStaffPosition(position)) {
      return NextResponse.json(
        { error: "Pick a position, or leave it not set." },
        { status: 400 }
      );
    }

    const { rows, crewNameById } = await loadFaculty();
    const existing = rows.find(
      (r) => (r.email ?? "").trim().toLowerCase() === email
    );
    if (existing) {
      const archived = existing.isArchived === true;
      return NextResponse.json(
        {
          error: archived
            ? `${email} belongs to an archived staff member. Restore them instead of adding a second record.`
            : `${email} is already on the staff list.`,
          existingId: String(existing.id),
          archived,
        },
        { status: 409 }
      );
    }

    let row = await createTeacher({
      firstName,
      lastName,
      email,
      role,
      position,
    });

    // Connecting is best-effort: the person is on the list either way,
    // and "Connect to Toddle" on their sheet retries it.
    let toddle: AdminFacultyCreateResponse["toddle"];
    try {
      toddle = await connectToToddle({
        firstName,
        lastName,
        email,
        create: body.createInToddle === true,
      });
      if (toddle.status === "linked" || toddle.status === "created") {
        const staffId = toddle.toddleStaffId;
        if (rows.some((r) => (r.teacherId ?? "").trim() === staffId)) {
          // Two rows on one Toddle id would fight over the name and
          // email every time Xano's staff sync runs.
          toddle = {
            status: "failed",
            detail:
              "That Toddle account is already connected to another staff record.",
          };
        } else {
          row = await updateTeacherProfile(String(row.id), {
            teacherId: staffId,
          });
        }
      }
    } catch (err) {
      console.error("[faculty] Toddle connect on add failed:", err);
      toddle = {
        status: "failed",
        detail: err instanceof Error ? err.message : String(err),
      };
    }

    // A new row has no switches, so only an Admin is on the Apply admin
    // list; anyone else leaves the cached list as it is.
    if (role === "Admin") invalidateAdminCache();
    const res: AdminFacultyCreateResponse = {
      member: toFacultyMember(row, crewNameById),
      toddle,
    };
    return NextResponse.json(res);
  } catch (err) {
    return handleAdminError(err);
  }
}
