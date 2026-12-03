import { NextRequest, NextResponse } from "next/server";
import {
  handleAdminError,
  invalidateAdminCache,
  requireAdmin,
} from "@/lib/admin-auth";
import {
  crewKey,
  loadFaculty,
  toFacultyMember,
  updateTeacherProfile,
  type FacultyMember,
  type TeacherProfilePatch,
} from "@/lib/faculty";
import {
  hasAppAccess,
  isStaffRole,
  packAppAccess,
  STAFF_APPS,
} from "@/lib/faculty-apps";
import {
  pushArchiveToToddle,
  pushProfileToToddle,
  toddleGender,
} from "@/lib/faculty-sync";
import { isToddleConfigured, type ToddleStaffBody } from "@/lib/toddle";

/**
 * One staff member on the master list.
 *
 *   PATCH — any subset of: firstName, lastName, email, phone, role,
 *     gender, department, cardName, crewsId, archived,
 *     notifyProfessionalism, notifyLunchDetention, appAccess (the full
 *     set of app switches, `{ apply: true, quiz: false, … }`).
 *
 * Order matters:
 *   1. A name / email / gender change on someone connected to Toddle is
 *      pushed to Toddle FIRST. Xano's staff sync copies name and email
 *      back from Toddle, so a change Toddle refused would be silently
 *      undone — if the push fails, nothing is saved.
 *   2. The master-list row is written.
 *   3. Crew: a crew has one leader (the rule every staff app reads, see
 *      the professionalism dashboard's lib/crew-leaders.ts), matched by
 *      crew NAME because crew rows are per school year. Assigning
 *      someone clears the crew from whoever held it. The new leader is
 *      written first, so a failure part way can leave two leaders but
 *      never drops the one just chosen.
 *   4. Archive / restore is mirrored to Toddle, best-effort. An account
 *      Toddle already has in that state counts as done.
 *
 * Archiving also turns off the person's email notifications and takes
 * them off their crew, in the same write. Neither comes back on a
 * restore, and neither can be set on someone who is archived.
 *
 * Two edits are refused because they would lock the signed-in admin
 * out of this very page: removing their own Apply access (archive,
 * role or switch) and changing their own email.
 */

export interface AdminFacultyUpdateResponse {
  member: FacultyMember;
  /** Things that didn't fully land, in sentences. */
  warnings: string[];
  /** Staff who no longer lead the crew this person was given. */
  replaced: string[];
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_TEXT = 120;

function bad(error: string, status = 400) {
  return NextResponse.json({ error }, { status });
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { admin } = await requireAdmin();
    const { id } = await params;
    const body = (await req.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    if (!body || typeof body !== "object") return bad("Invalid body");

    const { rows, crewNameById, currentCrews } = await loadFaculty();
    const row = rows.find((r) => String(r.id) === id);
    if (!row) return bad("That staff member doesn't exist.", 404);
    const before = toFacultyMember(row, crewNameById);

    const patch: TeacherProfilePatch = {};

    // ── Text fields ──────────────────────────────────────────────────
    for (const [key, column, label] of [
      ["firstName", "firstName", "First name"],
      ["lastName", "lastName", "Last name"],
      ["department", "department", "Department"],
      ["cardName", "card_name", "ID card name"],
    ] as const) {
      const value = body[key];
      if (value === undefined) continue;
      if (typeof value !== "string") return bad(`${label} must be text.`);
      const text = value.trim();
      if (text.length > MAX_TEXT) return bad(`${label} is too long.`);
      if ((key === "firstName" || key === "lastName") && !text) {
        return bad(`${label} can't be empty.`);
      }
      if (text !== before[key]) patch[column] = text;
    }

    if (body.email !== undefined) {
      if (typeof body.email !== "string") return bad("Email must be text.");
      const email = body.email.trim().toLowerCase();
      if (!EMAIL_RE.test(email)) return bad("Enter a valid email address.");
      if (email !== before.email) patch.email = email;
    }

    if (body.phone !== undefined) {
      if (typeof body.phone !== "string") return bad("Phone must be text.");
      let digits = body.phone.replace(/\D/g, "");
      if (digits.length === 11 && digits.startsWith("1")) digits = digits.slice(1);
      if (digits && digits.length !== 10) {
        return bad("Enter a 10-digit phone number, or leave it blank.");
      }
      if (digits !== before.phone) patch.phone = digits;
    }

    if (body.role !== undefined) {
      if (!isStaffRole(body.role)) return bad("Pick a role.");
      if (body.role !== before.role) patch.role = body.role;
    }

    if (body.gender !== undefined) {
      const gender = body.gender;
      if (gender !== "" && gender !== "male" && gender !== "female") {
        return bad("Title must be Mr., Ms. or not set.");
      }
      if (gender !== before.gender) patch.gender = gender;
    }

    for (const [key, column] of [
      ["archived", "isArchived"],
      ["notifyProfessionalism", "notify_professionalism"],
      ["notifyLunchDetention", "notify_lunch_detention"],
    ] as const) {
      const value = body[key];
      if (value === undefined) continue;
      if (typeof value !== "boolean") return bad(`${key} must be true or false.`);
      if (value !== before[key]) patch[column] = value;
    }

    // ── Crew ─────────────────────────────────────────────────────────
    let newCrewName: string | null = null;
    if (body.crewsId !== undefined) {
      const crewsId = Number(body.crewsId);
      if (!Number.isInteger(crewsId) || crewsId < 0) return bad("Pick a crew.");
      if (crewsId !== 0) {
        const crew = currentCrews.find((c) => c.id === crewsId);
        if (!crew) return bad("That crew isn't one of this year's crews.");
        newCrewName = crew.name;
      }
      if (crewsId !== before.crewsId) patch.crews_id = crewsId;
    }

    // ── Archiving ends their standing duties ─────────────────────────
    // The email switches and crew leadership go off with the archive,
    // whatever else the request asked for, and stay off after a restore.
    // The reminder crons skip archived rows already, but a switch left
    // on would start emailing again the day the person was restored,
    // and a crew can't be led by someone who has left.
    if (patch.isArchived === true) {
      if (before.notifyProfessionalism) patch.notify_professionalism = false;
      else delete patch.notify_professionalism;
      if (before.notifyLunchDetention) patch.notify_lunch_detention = false;
      else delete patch.notify_lunch_detention;
      if (before.crewsId !== 0) patch.crews_id = 0;
      else delete patch.crews_id;
      newCrewName = null;
    }

    // ── Role + app access ────────────────────────────────────────────
    const roleAfter = patch.role ?? before.role;
    let accessAfter: Record<string, boolean> | null =
      Object.keys(before.appAccess).length > 0 ? before.appAccess : null;
    if (body.appAccess !== undefined) {
      const raw = body.appAccess;
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        return bad("App access must be a set of switches.");
      }
      const switches: Record<string, boolean> = {};
      for (const app of STAFF_APPS) {
        const value = (raw as Record<string, unknown>)[app.key];
        if (typeof value === "boolean") switches[app.key] = value;
      }
      accessAfter = packAppAccess(roleAfter, switches);
      if (JSON.stringify(accessAfter ?? {}) !== JSON.stringify(before.appAccess)) {
        patch.app_access = accessAfter;
      }
    }

    if (Object.keys(patch).length === 0) {
      const same: AdminFacultyUpdateResponse = {
        member: before,
        warnings: [],
        replaced: [],
      };
      return NextResponse.json(same);
    }

    // ── Guards ───────────────────────────────────────────────────────
    const archivedAfter = patch.isArchived ?? before.archived;
    const emailAfter = patch.email ?? before.email;
    const isSelf =
      !before.archived && before.email === admin.email.trim().toLowerCase();
    if (isSelf) {
      const keepsApply =
        !archivedAfter &&
        hasAppAccess({ role: roleAfter, app_access: accessAfter }, "apply");
      if (!keepsApply) {
        return bad(
          "That would remove your own access to Apply. Ask another admin to make this change."
        );
      }
      if (patch.email !== undefined) {
        return bad(
          "Changing your own email would sign you out of Apply. Ask another admin to change it."
        );
      }
    }
    // Someone who stays archived can't be handed a duty archiving took
    // away; a restore in the same request may set them.
    if (before.archived && archivedAfter) {
      if (
        patch.notify_professionalism === true ||
        patch.notify_lunch_detention === true
      ) {
        return bad("Restore them before turning on email notifications.");
      }
      if (patch.crews_id) return bad("Restore them before giving them a crew.");
    }
    if (!archivedAfter && (patch.email !== undefined || patch.isArchived === false)) {
      const clash = rows.find(
        (r) =>
          String(r.id) !== id &&
          r.isArchived !== true &&
          (r.email ?? "").trim().toLowerCase() === emailAfter
      );
      if (clash) {
        return bad(
          `${emailAfter} is already used by another active staff member.`,
          409
        );
      }
    }

    const warnings: string[] = [];

    // ── 1. Toddle first, for the fields its sync owns ────────────────
    const toddleBody: ToddleStaffBody = {};
    if (patch.firstName !== undefined) toddleBody.firstName = patch.firstName;
    if (patch.lastName !== undefined) toddleBody.lastName = patch.lastName;
    if (patch.email !== undefined) toddleBody.email = patch.email;
    if (patch.gender !== undefined) {
      const g = toddleGender(patch.gender);
      if (g) toddleBody.gender = g;
    }
    if (before.toddleStaffId && Object.keys(toddleBody).length > 0) {
      if (!isToddleConfigured()) {
        if (toddleBody.firstName || toddleBody.lastName || toddleBody.email) {
          warnings.push(
            "Toddle isn't configured on this server, so its copy wasn't updated. The next Toddle sync will put the old name and email back."
          );
        }
      } else {
        try {
          await pushProfileToToddle(before.toddleStaffId, toddleBody);
        } catch (err) {
          console.error("[faculty] Toddle profile push failed:", err);
          return bad(
            `Toddle refused the change, so nothing was saved. ${
              err instanceof Error ? err.message : String(err)
            }`,
            502
          );
        }
      }
    }

    // ── 2. The master list ───────────────────────────────────────────
    const saved = await updateTeacherProfile(id, patch);

    // ── 3. One leader per crew ───────────────────────────────────────
    const replaced: string[] = [];
    if (patch.crews_id !== undefined && newCrewName) {
      const outgoing = rows.filter(
        (r) =>
          String(r.id) !== id &&
          crewKey(crewNameById.get(Number(r.crews_id) || 0)) ===
            crewKey(newCrewName)
      );
      for (const other of outgoing) {
        try {
          await updateTeacherProfile(String(other.id), { crews_id: 0 });
          if (other.isArchived !== true) {
            replaced.push(toFacultyMember(other, crewNameById).name);
          }
        } catch (err) {
          console.error("[faculty] clearing previous crew leader failed:", err);
          warnings.push(
            `${toFacultyMember(other, crewNameById).name} is still on ${newCrewName} too: clearing them failed.`
          );
        }
      }
    }

    // ── 4. Archive / restore in Toddle ───────────────────────────────
    if (patch.isArchived !== undefined && before.toddleStaffId) {
      const result = await pushArchiveToToddle(
        before.toddleStaffId,
        patch.isArchived
      );
      if (result.status === "failed") {
        warnings.push(
          `Toddle wasn't updated (${result.detail}). ${
            patch.isArchived ? "Archive" : "Restore"
          } them in Toddle by hand.`
        );
      } else if (result.status === "skipped") {
        warnings.push(result.detail);
      }
    }

    // Role, switches, archive and email decide who may use Apply, and
    // the name is what Apply signs their notes with. Nothing else on
    // the row is in the admin list, so a phone or crew edit leaves the
    // cached list alone (every admin route waits on a refetch of it).
    if (
      patch.role !== undefined ||
      patch.app_access !== undefined ||
      patch.isArchived !== undefined ||
      patch.email !== undefined ||
      patch.firstName !== undefined ||
      patch.lastName !== undefined
    ) {
      invalidateAdminCache();
    }

    const res: AdminFacultyUpdateResponse = {
      member: toFacultyMember(saved, crewNameById),
      warnings,
      replaced,
    };
    return NextResponse.json(res);
  } catch (err) {
    return handleAdminError(err);
  }
}
