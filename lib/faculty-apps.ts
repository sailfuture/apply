/**
 * Roles and per-app access for the staff master list (`teachers`,
 * school-operations Xano workspace). Pure — imported by the Faculty &
 * Staff page and by the server-side admin gate.
 *
 * ROLE is one value per person, and it is both their access tier and
 * their job:
 *
 *   Admin             — the admin tier in every staff app.
 *   Senior Educator   — gets the yearly allotment of break-week days
 *                       off (Operations → Senior Teacher Days
 *                       Off).
 *   Educator          — a teacher.
 *   AmeriCorps Member — gets a flex-time hours bank (Operations →
 *                       AmeriCorps Flex Time).
 *   Work Based Learning — the work-based learning team (added
 *                       2026-12-02); no time off of its own.
 *   Staff             — everyone else.
 *
 * Every staff app treats "Admin" as the admin tier and anything else as
 * a regular user, so the other five differ only in what Apply does with
 * them: time off, and which table of the staff list they are in.
 *
 * One value means nobody is two of these. In particular an Admin gets
 * no break days. That was chosen over a second "position" dropdown on
 * 2026-12-02; the `teachers.position` column still exists in Xano but
 * is no longer read or written.
 *
 * "Teacher" is what the list held before these roles existed, and what
 * rows made outside Apply still get. It reads as "Educator" (see
 * `normalizeStaffRole`); stored rows are not rewritten.
 *
 * APP ACCESS is `teachers.app_access`, a JSON object of switches keyed
 * by app: `{ "apply": true, "quiz": false }`. A key that is MISSING
 * means "that app's default", which is what each app did before the
 * switches existed — Apply: only Admins; every other app: any active
 * staff member. So an untouched row behaves exactly as it always has,
 * and a switch is only stored once someone flips it away from the
 * default (see `packAppAccess`).
 *
 * `enforced` says whether the app actually reads its switch yet. Apply
 * does (lib/admin-auth.ts). The others still let any active staff
 * member in until they adopt `hasAppAccess`; the page says so rather
 * than pretending a switch works.
 */

export const STAFF_ROLES = [
  "Admin",
  "Senior Educator",
  "Educator",
  "AmeriCorps Member",
  "Work Based Learning",
  "Staff",
] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

export function isStaffRole(value: unknown): value is StaffRole {
  return (STAFF_ROLES as readonly string[]).includes(value as string);
}

/** Each role as a heading for a group of people. */
export const STAFF_ROLE_PLURAL: Record<StaffRole, string> = {
  Admin: "Admins",
  "Senior Educator": "Senior Educators",
  Educator: "Educators",
  "AmeriCorps Member": "AmeriCorps Members",
  "Work Based Learning": "Work Based Learning",
  Staff: "Staff",
};

/** A stored `teachers.role` as one of `STAFF_ROLES`, or "" when the row
 *  has none. "Teacher", the pre-2026-12 spelling, is an Educator. A
 *  value this app doesn't know is kept as it is. */
export function normalizeStaffRole(raw: string | null | undefined): string {
  const role = (raw ?? "").trim();
  return role === "Teacher" ? "Educator" : role;
}

/** Roles that take break-week days off against an allotment. */
export function roleHasTimeOff(role: string | null | undefined): boolean {
  return normalizeStaffRole(role) === "Senior Educator";
}

/** Roles that keep a flex-time hours bank. */
export function roleHasFlexTime(role: string | null | undefined): boolean {
  return normalizeStaffRole(role) === "AmeriCorps Member";
}

export interface StaffApp {
  key: string;
  label: string;
  /** What turning it on lets the person do. */
  description: string;
  /** True once the app itself checks the switch. */
  enforced: boolean;
  /** Access when the row has no stored switch for this app. */
  defaultFor: (role: string) => boolean;
}

const anyStaff = () => true;

export const STAFF_APPS: readonly StaffApp[] = [
  {
    key: "apply",
    label: "Apply admin",
    description:
      "This admin site: leads, applications, enrollment, billing and messages.",
    enforced: true,
    defaultFor: (role) => role === "Admin",
  },
  {
    key: "professionalism",
    label: "Professionalism",
    description: "Daily scores, discipline, ID cards and crew pages.",
    enforced: false,
    defaultFor: anyStaff,
  },
  {
    key: "quiz",
    label: "Quiz",
    description: "Building and running quizzes, crew crests.",
    enforced: false,
    defaultFor: anyStaff,
  },
  {
    key: "seniors",
    label: "Senior Dashboard",
    description: "Senior projects and graduation tracking.",
    enforced: false,
    defaultFor: anyStaff,
  },
  {
    key: "curriculum",
    label: "Curriculum",
    description: "Course maps and unit planning.",
    enforced: false,
    defaultFor: anyStaff,
  },
  {
    key: "flavor_lab",
    label: "Flavor Lab",
    description: "The hospitality program's kitchen app.",
    enforced: false,
    defaultFor: anyStaff,
  },
];

const APP_BY_KEY = new Map(STAFF_APPS.map((a) => [a.key, a]));

/** The stored switches, reduced to known apps with real booleans.
 *  Anything else in the column (a stray key, a string) is dropped. */
export function normalizeAppAccess(raw: unknown): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (APP_BY_KEY.has(key) && typeof value === "boolean") out[key] = value;
  }
  return out;
}

/** Whether a staff member may use an app: their stored switch when
 *  there is one, the app's default for their role when there isn't.
 *  An unknown app key is always false. */
export function hasAppAccess(
  member: { role?: string | null; app_access?: unknown },
  appKey: string
): boolean {
  const app = APP_BY_KEY.get(appKey);
  if (!app) return false;
  const stored = normalizeAppAccess(member.app_access)[appKey];
  return typeof stored === "boolean"
    ? stored
    : app.defaultFor((member.role ?? "").trim());
}

/** Every app's effective on/off for a person, for the switches. */
export function effectiveAppAccess(member: {
  role?: string | null;
  app_access?: unknown;
}): Record<string, boolean> {
  return Object.fromEntries(
    STAFF_APPS.map((a) => [a.key, hasAppAccess(member, a.key)])
  );
}

/**
 * What to store for a set of switches: only the ones that differ from
 * the default for the person's role, or null when none do. Keeping
 * defaults out of the column is what lets a later role change carry
 * its own defaults (an Educator promoted to Admin gets Apply without
 * anyone remembering to flip the switch).
 */
export function packAppAccess(
  role: string,
  switches: Record<string, boolean>
): Record<string, boolean> | null {
  const out: Record<string, boolean> = {};
  for (const app of STAFF_APPS) {
    const value = switches[app.key];
    if (typeof value === "boolean" && value !== app.defaultFor(role)) {
      out[app.key] = value;
    }
  }
  return Object.keys(out).length > 0 ? out : null;
}
