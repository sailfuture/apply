import {
  deleteWorkspaceUserPhoto,
  getWorkspaceUser,
  isGoogleAdminConfigured,
  setWorkspaceUserPhoto,
} from "@/lib/google-admin";
import {
  archiveStaff,
  createStaff,
  getAllStaff,
  isToddleConfigured,
  unarchiveStaff,
  updateStaff,
  uploadStaffProfileImage,
  type ToddleStaffBody,
} from "@/lib/toddle";

/**
 * A staff member's two outside accounts: their Toddle staff record and
 * their Google Workspace (Gmail) account. Everything here runs AFTER —
 * or, for a name/email change, just before — the master-list write in
 * lib/faculty.ts, and reports an outcome instead of throwing, so the
 * page can say exactly what reached where.
 */

export type OutsideStatus = "synced" | "removed" | "skipped" | "failed";

export interface OutsideResult {
  status: OutsideStatus;
  /** One sentence for the toast. */
  detail: string;
}

const message = (err: unknown) =>
  err instanceof Error ? err.message : String(err);

/** Only school addresses have a Workspace account to update. */
const SCHOOL_EMAIL = /@sailfuture(academy)?\.org$/i;

/** `teachers.gender` ("male" / "female") in Toddle's spelling. Blank
 *  maps to nothing: Toddle ignores a null and has no "unset". */
export function toddleGender(gender: string | null | undefined): string | undefined {
  const g = (gender ?? "").trim().toLowerCase();
  return g === "male" ? "M" : g === "female" ? "F" : undefined;
}

/* ───────────────────────────── Photo ───────────────────────────── */

export async function pushPhotoToToddle(
  toddleStaffId: string,
  image: Buffer
): Promise<OutsideResult> {
  if (!toddleStaffId) {
    return {
      status: "skipped",
      detail: "Not connected to Toddle, so the Toddle photo wasn't changed.",
    };
  }
  if (!isToddleConfigured()) {
    return { status: "skipped", detail: "Toddle isn't configured on this server." };
  }
  try {
    await uploadStaffProfileImage(toddleStaffId, image.toString("base64"));
    return { status: "synced", detail: "Set as the Toddle profile photo." };
  } catch (err) {
    console.error("[faculty-sync] Toddle photo push failed:", err);
    return { status: "failed", detail: message(err) };
  }
}

/** Set (image) or remove (null) the Google account photo — what Gmail,
 *  Meet, Calendar and Classroom show for the person. */
export async function pushPhotoToGoogle(
  email: string,
  image: Buffer | null
): Promise<OutsideResult> {
  const addr = email.trim().toLowerCase();
  if (!addr || !SCHOOL_EMAIL.test(addr)) {
    return {
      status: "skipped",
      detail: addr
        ? `${addr} isn't a school address, so there's no Google account to update.`
        : "No email on file, so there's no Google account to update.",
    };
  }
  if (!isGoogleAdminConfigured()) {
    return { status: "skipped", detail: "Google Admin isn't configured on this server." };
  }
  try {
    const user = await getWorkspaceUser(addr);
    if (!user) {
      return {
        status: "skipped",
        detail: `No Google account exists at ${addr}.`,
      };
    }
    if (image == null) {
      await deleteWorkspaceUserPhoto(addr);
      return { status: "removed", detail: `Removed the Google profile photo for ${addr}.` };
    }
    await setWorkspaceUserPhoto(addr, image);
    return { status: "synced", detail: `Set as the Google profile photo for ${addr}.` };
  } catch (err) {
    console.error("[faculty-sync] Google photo push failed:", err);
    return { status: "failed", detail: message(err) };
  }
}

/* ─────────────────────────── Toddle record ─────────────────────────── */

/**
 * Push a name / email / gender change to the person's Toddle record.
 * THROWS on failure, unlike the rest of this file: Xano's staff sync
 * copies name and email back from Toddle, so saving a change here that
 * Toddle refused would be silently undone. The caller saves nothing
 * when this fails.
 */
export async function pushProfileToToddle(
  toddleStaffId: string,
  body: ToddleStaffBody
): Promise<void> {
  await updateStaff(toddleStaffId, body);
}

/** Toddle's 400 for ANY write to an archived account, the archive call
 *  included: `user is archived, unarchive user to perform this action`. */
const TODDLE_USER_ARCHIVED = /user is archived/i;

/**
 * Mirror archive / restore onto the Toddle account. Best-effort.
 *
 * Toddle answers 400, not 200, when there is nothing to change, so an
 * account that is already in the wanted state counts as done: staff
 * are often archived in Toddle by hand before anyone gets to this page
 * (seen 2026-12-02), and plenty of people archived here still have a
 * live Toddle account, which a restore would find already active.
 */
export async function pushArchiveToToddle(
  toddleStaffId: string,
  archived: boolean
): Promise<OutsideResult> {
  if (!toddleStaffId) {
    return { status: "skipped", detail: "Not connected to Toddle." };
  }
  if (!isToddleConfigured()) {
    return { status: "skipped", detail: "Toddle isn't configured on this server." };
  }
  try {
    if (archived) await archiveStaff(toddleStaffId);
    else await unarchiveStaff(toddleStaffId);
    return {
      status: "synced",
      detail: archived ? "Archived in Toddle too." : "Restored in Toddle too.",
    };
  } catch (err) {
    if (archived && TODDLE_USER_ARCHIVED.test(message(err))) {
      return { status: "synced", detail: "Already archived in Toddle." };
    }
    // Toddle's wording for "already active" isn't documented, so ask
    // instead of guessing: GET /staff lists active accounts only.
    if (!archived && (await isActiveInToddle(toddleStaffId))) {
      return { status: "synced", detail: "Already active in Toddle." };
    }
    console.error("[faculty-sync] Toddle archive push failed:", err);
    return { status: "failed", detail: message(err) };
  }
}

/** Whether Toddle lists this staff id as active. False when the list
 *  can't be read: the caller is deciding whether to forgive an error. */
async function isActiveInToddle(toddleStaffId: string): Promise<boolean> {
  try {
    const staff = await getAllStaff();
    return staff.some((s) => s.id === toddleStaffId);
  } catch (err) {
    console.error("[faculty-sync] Toddle staff list read failed:", err);
    return false;
  }
}

export type ToddleConnectOutcome =
  | { status: "linked"; toddleStaffId: string; detail: string }
  | { status: "created"; toddleStaffId: string; detail: string }
  /** Nobody in Toddle has this email and `create` wasn't asked for. */
  | { status: "not_found"; detail: string }
  | { status: "unconfigured"; detail: string };

/**
 * Find the person's Toddle staff record by email and, when there is
 * none and `create` is set, make one. Matching is on email only — it
 * is unique in Toddle and it's what staff sign in with; a name match
 * would happily link "Ms. Manke" to the wrong Manke.
 */
export async function connectToToddle(input: {
  firstName: string;
  lastName: string;
  email: string;
  gender?: string;
  create: boolean;
}): Promise<ToddleConnectOutcome> {
  if (!isToddleConfigured()) {
    return { status: "unconfigured", detail: "Toddle isn't configured on this server." };
  }
  const email = input.email.trim().toLowerCase();
  const staff = await getAllStaff();
  const match = staff.find((s) => (s.email ?? "").trim().toLowerCase() === email);
  if (match) {
    return {
      status: "linked",
      toddleStaffId: match.id,
      detail: `Connected to the Toddle account for ${email}.`,
    };
  }
  if (!input.create) {
    return {
      status: "not_found",
      detail: `No active Toddle staff account uses ${email}.`,
    };
  }
  const gender = toddleGender(input.gender);
  const id = await createStaff({
    firstName: input.firstName,
    lastName: input.lastName,
    email,
    ...(gender ? { gender } : {}),
  });
  return {
    status: "created",
    toddleStaffId: id,
    detail: `Created a Toddle staff account for ${email}.`,
  };
}
