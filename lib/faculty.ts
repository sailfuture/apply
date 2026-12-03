import { xanoFetch } from "@/lib/xano-fetch";
import { getXanoHost } from "@/lib/xano";
import { normalizeAppAccess, normalizeStaffRole } from "@/lib/faculty-apps";

/**
 * The staff master list — the `teachers` table in the school-operations
 * Xano workspace (workspace 2), served by the Toddle API group
 * (`fJsHVIeC`). It is the one roster every staff app reads: who is
 * staff, who is an Admin, which crew they lead, their photo. The
 * Faculty & Staff page (/admin/faculty) is its editor.
 *
 * Endpoints (the last three were added for this page, 2026-12-01):
 *   GET   teachers_all                      every row, archived included
 *                                           (GET teachers hides archived)
 *   POST  teachers                          new row
 *   PATCH teachers/{id}/profile             saves "" / 0 / false, so a
 *                                           field can be cleared (the
 *                                           plain PATCH drops empties)
 *   POST / DELETE teachers/{id}/headshot    one image written to BOTH
 *                                           `headshot` (ID cards) and
 *                                           `picture` (crew wall)
 *   GET   crews, GET schoolyears
 *
 * Xano's Toddle staff sync overwrites `firstName`, `lastName` and
 * `email` on every row that has a `teacherId` (the Toddle staff id), so
 * those three are pushed to Toddle before they are saved here — see
 * app/api/admin/faculty/[id]/route.ts.
 *
 * Server only: the routes under /api/admin/faculty call these after
 * `requireAdmin`.
 */

function base(): string {
  return `${getXanoHost()}/api:fJsHVIeC`;
}

/** The professionalism dashboard sends this key on teachers writes for
 *  a Xano guard that isn't live yet; sending it too means these writes
 *  keep working the day it is switched on. */
function writeHeaders(): Record<string, string> {
  const key = process.env.XANO_TEACHERS_KEY?.trim();
  return key ? { Authorization: `Bearer ${key}` } : {};
}

interface XanoImage {
  url?: string | null;
  path?: string | null;
}

/** A `teachers` row as Xano returns it. */
export interface XanoTeacher {
  id: string;
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
  phone?: string | null;
  /** One of `STAFF_ROLES`, or the older "Teacher" (read as
   *  "Educator"). The table also has a `position` column, unused
   *  since roles took over what it decided. */
  role?: string | null;
  gender?: string | null;
  department?: string | null;
  card_name?: string | null;
  /** Toddle staff id; "" when the person has no Toddle account. */
  teacherId?: string | null;
  crews_id?: number | null;
  isArchived?: boolean | null;
  notify_professionalism?: boolean | null;
  notify_lunch_detention?: boolean | null;
  headshot?: XanoImage | null;
  picture?: XanoImage | null;
  app_access?: unknown;
}

export interface XanoCrew {
  id: number;
  name: string;
  schoolyears_id: number | null;
}

interface XanoSchoolYear {
  id: number;
  isActive?: boolean | null;
  startDate?: string | null;
  endDate?: string | null;
}

/** What the page works with. */
export interface FacultyMember {
  id: string;
  firstName: string;
  lastName: string;
  /** "First Last", or the email when both are blank. */
  name: string;
  email: string;
  /** Bare digits, "" when unset. */
  phone: string;
  /** One of `STAFF_ROLES` (lib/faculty-apps.ts), or "" on rows nobody
   *  has set. Decides admin tools, who gets break-week time off and a
   *  flex-time bank, and which table of the list the person is in. */
  role: string;
  /** "male" | "female" | "" — decides Mr. / Ms. on parent notices. */
  gender: string;
  department: string;
  /** Name printed on the ID card; "" means first + last. */
  cardName: string;
  crewsId: number;
  /** Name of the crew `crewsId` points at, whatever its year. */
  crewName: string | null;
  archived: boolean;
  notifyProfessionalism: boolean;
  notifyLunchDetention: boolean;
  /** Toddle staff id, "" when not connected. */
  toddleStaffId: string;
  photoUrl: string | null;
  /** Stored app switches only — see lib/faculty-apps.ts. */
  appAccess: Record<string, boolean>;
}

export interface CrewOption {
  id: number;
  name: string;
}

async function readJson<T>(res: Response, what: string): Promise<T> {
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`${what} failed (${res.status}): ${text.slice(0, 300)}`);
  }
  return res.json() as Promise<T>;
}

function imageUrl(image: XanoImage | null | undefined): string | null {
  if (!image || typeof image !== "object") return null;
  if (typeof image.url === "string" && image.url) return image.url;
  if (typeof image.path === "string" && image.path) {
    return `${getXanoHost()}${image.path}`;
  }
  return null;
}

export function toFacultyMember(
  row: XanoTeacher,
  crewNameById: Map<number, string>
): FacultyMember {
  const firstName = (row.firstName ?? "").trim();
  const lastName = (row.lastName ?? "").trim();
  const email = (row.email ?? "").trim().toLowerCase();
  const crewsId = Number(row.crews_id) || 0;
  return {
    id: String(row.id),
    firstName,
    lastName,
    name: `${firstName} ${lastName}`.trim() || email || "Unnamed",
    email,
    phone: String(row.phone ?? "").replace(/\D/g, ""),
    role: normalizeStaffRole(row.role),
    gender: (row.gender ?? "").trim().toLowerCase(),
    department: (row.department ?? "").trim(),
    cardName: (row.card_name ?? "").trim(),
    crewsId,
    crewName: crewsId ? crewNameById.get(crewsId) ?? null : null,
    archived: row.isArchived === true,
    notifyProfessionalism: row.notify_professionalism === true,
    notifyLunchDetention: row.notify_lunch_detention === true,
    toddleStaffId: (row.teacherId ?? "").trim(),
    // One upload writes both columns; `picture` covers a row whose
    // image was set by hand in Xano before that.
    photoUrl: imageUrl(row.headshot) ?? imageUrl(row.picture),
    appAccess: normalizeAppAccess(row.app_access),
  };
}

/** Every staff row, archived included. */
export async function listTeachers(): Promise<XanoTeacher[]> {
  const res = await xanoFetch(`${base()}/teachers_all`, { cache: "no-store" });
  const rows = await readJson<XanoTeacher[]>(res, "Staff list");
  return Array.isArray(rows) ? rows : [];
}

export async function listCrews(): Promise<XanoCrew[]> {
  const res = await xanoFetch(`${base()}/crews`, { cache: "no-store" });
  const rows = await readJson<XanoCrew[]>(res, "Crew list");
  return (Array.isArray(rows) ? rows : [])
    .filter((c) => Number.isInteger(c?.id))
    .map((c) => ({
      id: c.id,
      name: String(c.name ?? "").trim(),
      schoolyears_id: c.schoolyears_id ?? null,
    }));
}

/**
 * The school year whose crews are assignable right now: the one whose
 * dates contain today, else the one flagged active, else the newest
 * year that has crews. Chosen by date first because the active flag is
 * flipped by hand and lags the calendar every August.
 */
export async function currentSchoolYearId(
  crews: XanoCrew[]
): Promise<number | null> {
  let years: XanoSchoolYear[] = [];
  try {
    const res = await xanoFetch(`${base()}/schoolyears`, { cache: "no-store" });
    const rows = await readJson<XanoSchoolYear[]>(res, "School years");
    years = Array.isArray(rows) ? rows : [];
  } catch (err) {
    console.error("[faculty] schoolyears read failed:", err);
  }
  const withCrews = new Set(crews.map((c) => c.schoolyears_id));
  const today = new Date().toISOString().slice(0, 10);
  const byDate = years.find(
    (y) =>
      withCrews.has(y.id) &&
      !!y.startDate &&
      !!y.endDate &&
      y.startDate <= today &&
      today <= y.endDate
  );
  if (byDate) return byDate.id;
  const active = years.find((y) => y.isActive === true && withCrews.has(y.id));
  if (active) return active.id;
  const ids = crews
    .map((c) => c.schoolyears_id)
    .filter((id): id is number => typeof id === "number");
  return ids.length > 0 ? Math.max(...ids) : null;
}

/** Fields `PATCH teachers/{id}/profile` accepts. A key that is present
 *  is written as-is ("" / 0 / false clear the field); a key left out is
 *  untouched. */
export interface TeacherProfilePatch {
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
  role?: string;
  gender?: string;
  department?: string;
  card_name?: string;
  teacherId?: string;
  crews_id?: number;
  isArchived?: boolean;
  notify_professionalism?: boolean;
  notify_lunch_detention?: boolean;
  app_access?: Record<string, boolean> | null;
}

export async function updateTeacherProfile(
  id: string,
  patch: TeacherProfilePatch
): Promise<XanoTeacher> {
  const res = await xanoFetch(
    `${base()}/teachers/${encodeURIComponent(id)}/profile`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...writeHeaders() },
      body: JSON.stringify(patch),
    }
  );
  return readJson<XanoTeacher>(res, "Staff save");
}

/**
 * Add a staff row. The generated `POST teachers` only reliably sets
 * what the table defaults give it, so every field is then written
 * through the profile endpoint — the row ends up right whichever of
 * the two did the work.
 */
export async function createTeacher(
  data: Required<
    Pick<TeacherProfilePatch, "firstName" | "lastName" | "email" | "role">
  > &
    TeacherProfilePatch
): Promise<XanoTeacher> {
  const res = await xanoFetch(`${base()}/teachers`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...writeHeaders() },
    body: JSON.stringify({
      firstName: data.firstName,
      lastName: data.lastName,
      email: data.email,
      role: data.role,
      isArchived: false,
    }),
  });
  const created = await readJson<XanoTeacher>(res, "Staff create");
  if (!created?.id) throw new Error("Staff create returned no id");
  return updateTeacherProfile(String(created.id), {
    ...data,
    isArchived: false,
  });
}

/** Store a new headshot. Xano writes it to `headshot` and `picture`
 *  and deletes the file it replaced. */
export async function uploadTeacherHeadshot(
  id: string,
  file: Blob,
  filename: string
): Promise<XanoTeacher> {
  const form = new FormData();
  form.append("headshot", file, filename);
  const res = await xanoFetch(
    `${base()}/teachers/${encodeURIComponent(id)}/headshot`,
    { method: "POST", headers: writeHeaders(), body: form }
  );
  return readJson<XanoTeacher>(res, "Photo upload");
}

export async function deleteTeacherHeadshot(id: string): Promise<XanoTeacher> {
  const res = await xanoFetch(
    `${base()}/teachers/${encodeURIComponent(id)}/headshot`,
    { method: "DELETE", headers: writeHeaders() }
  );
  return readJson<XanoTeacher>(res, "Photo remove");
}

/** Everything the list route and the write routes start from. */
export async function loadFaculty(): Promise<{
  rows: XanoTeacher[];
  crews: XanoCrew[];
  crewNameById: Map<number, string>;
  /** This year's crews, A–Z — the ones a person can be assigned to. */
  currentCrews: CrewOption[];
}> {
  const [rows, crews] = await Promise.all([listTeachers(), listCrews()]);
  const yearId = await currentSchoolYearId(crews);
  return {
    rows,
    crews,
    crewNameById: new Map(crews.map((c) => [c.id, c.name])),
    currentCrews: crews
      .filter((c) => c.schoolyears_id === yearId)
      .map((c) => ({ id: c.id, name: c.name }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}

export const crewKey = (name: string | null | undefined) =>
  (name ?? "").trim().toLowerCase();
