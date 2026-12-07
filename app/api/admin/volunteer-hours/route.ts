import { withServerTiming } from "@/lib/server-timing";
import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, handleAdminError } from "@/lib/admin-auth";
import { xano } from "@/lib/xano";
import type {
  XanoSchoolCalendarDay,
  XanoSchoolCalendarEvent,
  XanoVolunteerHours,
} from "@/lib/xano";
import { buildYearFamilies, type YearFamily } from "@/lib/year-families";
import {
  familyVolunteerGoals,
  goalFor,
  type VolunteerGoal,
} from "@/lib/volunteer-goal";

/** One family row for the volunteer-hours page — every family the
 *  admin could credit, flagged with whether they're enrolled for the
 *  year (the tracker lists enrolled families), with the hours they
 *  owe: 40 for a full year, 3 a month from their enrollment month for
 *  a family that joined mid-year (see lib/volunteer-goal.ts). */
export type VolunteerFamily = YearFamily & { goal: VolunteerGoal };

/** Calendar event joined with its day's date (events pin to a
 *  `school_calendar` day row, which owns the date). */
export type VolunteerEvent = XanoSchoolCalendarEvent & { date: string };

/** One family's RSVP, family name joined for display. */
export interface EventRsvpRow {
  id: number;
  school_calendar_events_id: number;
  registration_families_id: number;
  family_name: string;
  spots: number;
  comment: string;
}

export interface AdminVolunteerHoursResponse {
  entries: XanoVolunteerHours[];
  families: VolunteerFamily[];
  events: VolunteerEvent[];
  /** Parent RSVPs across all events (page groups by event). Empty
   *  when the `school_event_rsvps` table doesn't exist yet. */
  rsvps: EventRsvpRow[];
  /** The year's day rows — the shared event dialog needs them to
   *  resolve a picked date to its `school_calendar_id`. */
  days: XanoSchoolCalendarDay[];
}

/** A family whose entry didn't save, with a message an admin can act on. */
export interface FailedFamily {
  familyId: number;
  error: string;
  /** Xano was busy or restarting; nothing was saved, safe to retry. */
  busy?: boolean;
}

/** Xano's own "busy / restarting" answers (its nginx page on a 503). */
const BUSY_ERROR = /^Xano error (429|502|503|504)\b/;

const BUSY_MESSAGE =
  "The database was busy and didn't save this. Nothing was added, so it's safe to try again in a minute.";

function isBusyError(err: unknown): boolean {
  return err instanceof Error && BUSY_ERROR.test(err.message);
}

/** Turn a Xano failure into one sentence, never a raw HTML error page. */
function friendlySaveError(err: unknown): string {
  if (isBusyError(err)) return BUSY_MESSAGE;
  const msg = err instanceof Error ? err.message : "";
  if (!msg || /<html/i.test(msg)) return "Couldn't save hours.";
  return msg;
}

type NewEntry = Omit<
  XanoVolunteerHours,
  "id" | "created_at" | "activity_description" | "activity_category"
>;

/**
 * Create one entry, riding out a moment of Xano being busy.
 *
 * Xano shares one instance with the student dashboard and Passage
 * Logs, and under load its nginx answers 503 "Service Temporarily
 * Unavailable" (2026-12-02: Laura adding 2 hours for one family).
 * Reads already retry that (lib/xano-fetch.ts); writes don't, because
 * a write Xano finished after we gave up would be repeated. So here,
 * after a busy answer, we wait, read the family's entries straight
 * from Xano, and write again only if no matching row is there. If
 * that check can't run, we don't write again: the family is reported
 * as failed rather than risk logging the hours twice.
 */
async function createEntry(row: NewEntry): Promise<XanoVolunteerHours> {
  const startedAt = Date.now();
  try {
    return await xano.volunteerHours.create(row);
  } catch (err) {
    if (!isBusyError(err)) throw err;
    await new Promise((r) => setTimeout(r, 1500));
    const saved = await xano.volunteerHours
      .getByFamilyStrict(
        row.registration_families_id,
        row.registration_school_years_id
      )
      .catch(() => null);
    if (saved === null) throw err;
    const match = saved.find(
      (e) =>
        e.entry_date === row.entry_date &&
        Number(e.hours) === row.hours &&
        Number(e.school_calendar_events_id || 0) ===
          row.school_calendar_events_id &&
        // Not the note: when Xano drops it (no `note` input on the
        // endpoint), the saved row reads "" and a note check would
        // miss the row that DID save and write the hours twice.
        Number(e.created_at) >= startedAt - 60_000
    );
    if (match) return match;
    return await xano.volunteerHours.create(row);
  }
}

/**
 * Admin volunteer-hours workspace data + bulk entry creation.
 *
 *   GET ?yearId=Y → { entries, families, events } — the year's hour
 *     entries, every family (enrolled-flagged via the shared stage
 *     bucketing), and the year's calendar events with dates so the
 *     page can join entries → events and offer event linking.
 *
 *   POST { yearId, familyIds: number[], hours, entryDate,
 *          eventId?, approved? } — one entry per family (how event
 *     attendees are credited in bulk, and how single manual entries
 *     are added). Admin-created entries default to approved, stamped
 *     with the admin's name + time.
 */
async function handleGET(req: NextRequest) {
  try {
    await requireAdmin();
    const yearId = Number(req.nextUrl.searchParams.get("yearId"));
    if (!Number.isFinite(yearId) || yearId <= 0) {
      return NextResponse.json(
        { error: "yearId is required" },
        { status: 400 }
      );
    }

    const [
      entriesR,
      familiesR,
      daysR,
      eventsR,
      fapR,
      srpR,
      appsR,
      studentsR,
      rsvpsR,
      yearR,
    ] = await Promise.allSettled([
      xano.volunteerHours.getAll(),
      xano.families.getAll(),
      xano.schoolCalendar.getByYear(yearId),
      xano.schoolCalendarEvents.getAll(),
      xano.familyApplicationProgress.getByYear(yearId),
      xano.studentRegistrationProgress.getByYear(yearId),
      xano.applications.getAll(),
      xano.students.getAll(),
      xano.eventRsvps.getAll(),
      xano.schoolYears.getById(yearId),
    ]);
    const val = <T,>(r: PromiseSettledResult<T[]>): T[] =>
      r.status === "fulfilled" ? r.value : [];
    for (const [label, r] of [
      ["entries", entriesR],
      ["families", familiesR],
      ["days", daysR],
      ["events", eventsR],
      ["school year", yearR],
    ] as const) {
      if (r.status === "rejected") {
        console.error(
          `[/api/admin/volunteer-hours] failed to load ${label}:`,
          r.reason
        );
      }
    }

    const entries = val(entriesR).filter(
      (e) => Number(e.registration_school_years_id) === yearId
    );
    entries.sort((a, b) =>
      (a.entry_date ?? "").localeCompare(b.entry_date ?? "")
    );

    // Each family's goal from its enrollment month. With the school
    // year unreadable every family reads as a full year (40), which is
    // what the page showed before goals were prorated.
    const goals = familyVolunteerGoals({
      yearId,
      year: yearR.status === "fulfilled" ? yearR.value : null,
      applications: val(appsR),
      students: val(studentsR),
    });
    const families: VolunteerFamily[] = buildYearFamilies({
      yearId,
      families: val(familiesR),
      fap: val(fapR),
      srp: val(srpR),
      applications: val(appsR),
      students: val(studentsR),
    }).map((f) => ({ ...f, goal: goalFor(goals, f.id) }));

    const days = val(daysR);
    const dateByDay = new Map(days.map((d) => [d.id, d.date]));
    const events: VolunteerEvent[] = val(eventsR)
      .filter((e) => dateByDay.has(Number(e.school_calendar_id)))
      .map((e) => ({
        ...e,
        date: dateByDay.get(Number(e.school_calendar_id)) ?? "",
      }))
      .sort(
        (a, b) =>
          a.date.localeCompare(b.date) ||
          (a.start_time ?? 0) - (b.start_time ?? 0)
      );

    // RSVPs joined with family names for the per-event sign-up list.
    // Degrades to [] while the rsvps table doesn't exist yet.
    const familyNameById = new Map(
      val(familiesR).map((f) => [f.id, f.family_name?.trim() || `Family #${f.id}`])
    );
    const rsvps: EventRsvpRow[] = val(rsvpsR).map((r) => ({
      id: r.id,
      school_calendar_events_id: Number(r.school_calendar_events_id),
      registration_families_id: Number(r.registration_families_id),
      family_name:
        familyNameById.get(Number(r.registration_families_id)) ??
        `Family #${r.registration_families_id}`,
      spots: Number(r.spots) || 0,
      comment: (r.comment ?? "").trim(),
    }));

    days.sort((a, b) => a.date.localeCompare(b.date));
    return NextResponse.json({
      entries,
      families,
      events,
      rsvps,
      days,
    } satisfies AdminVolunteerHoursResponse);
  } catch (err) {
    return handleAdminError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const { admin } = await requireAdmin();
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json(
        { error: "Invalid JSON body" },
        { status: 400 }
      );
    }

    const yearId = Number(body.yearId);
    if (!Number.isFinite(yearId) || yearId <= 0) {
      return NextResponse.json(
        { error: "yearId is required" },
        { status: 400 }
      );
    }
    const rawIds: unknown[] = Array.isArray(body.familyIds)
      ? body.familyIds
      : [];
    const familyIds = [
      ...new Set(
        rawIds
          .map((v) => Number(v))
          .filter((n) => Number.isFinite(n) && n > 0)
      ),
    ];
    if (familyIds.length === 0) {
      return NextResponse.json(
        { error: "familyIds is required" },
        { status: 400 }
      );
    }
    if (familyIds.length > 200) {
      return NextResponse.json(
        { error: "Too many families in one request (max 200)" },
        { status: 400 }
      );
    }
    const hours = Number(body.hours);
    if (!Number.isFinite(hours) || hours <= 0 || hours > 100) {
      return NextResponse.json(
        { error: "hours must be between 0 and 100" },
        { status: 400 }
      );
    }
    const entryDate =
      typeof body.entryDate === "string" &&
      /^\d{4}-\d{2}-\d{2}$/.test(body.entryDate)
        ? body.entryDate
        : null;
    if (!entryDate) {
      return NextResponse.json(
        { error: "entryDate (YYYY-MM-DD) is required" },
        { status: 400 }
      );
    }
    const eventIdRaw = Number(body.eventId);
    const eventId =
      Number.isFinite(eventIdRaw) && eventIdRaw > 0 ? eventIdRaw : 0;
    const approved = body.approved !== false; // admin adds default approved
    // Optional free-text note ("rising junior meeting w/ Mr. Angelo").
    // Requires the `note` column on the Xano table — absent, Xano
    // drops the input and entries save without it.
    const note =
      typeof body.note === "string" ? body.note.trim().slice(0, 500) : "";

    const now = Date.now();
    const created: XanoVolunteerHours[] = [];
    const failed: FailedFamily[] = [];
    for (let i = 0; i < familyIds.length; i += 10) {
      const ids = familyIds.slice(i, i + 10);
      // allSettled, not all: one family hitting a busy Xano must not
      // hide the rows that DID save, or the admin retries the whole
      // batch and everyone else gets their hours twice.
      const results = await Promise.allSettled(
        ids.map((familyId) =>
          createEntry({
            registration_families_id: familyId,
            registration_school_years_id: yearId,
            entry_date: entryDate,
            hours,
            is_approved: approved,
            approved_time: approved ? now : 0,
            is_approved_admin: approved ? admin.name : "",
            edited_at: 0,
            school_calendar_events_id: eventId,
            note,
          })
        )
      );
      results.forEach((r, j) => {
        if (r.status === "fulfilled") {
          created.push(r.value);
        } else {
          console.error(
            `[/api/admin/volunteer-hours] create failed for family ${ids[j]}:`,
            r.reason
          );
          failed.push({
            familyId: ids[j],
            error: friendlySaveError(r.reason),
            busy: isBusyError(r.reason),
          });
        }
      });
    }

    if (created.length === 0) {
      return NextResponse.json(
        { error: failed[0]?.error ?? "Couldn't save hours.", created, failed },
        { status: failed.some((f) => f.busy) ? 503 : 500 }
      );
    }
    // Xano answers with the row as stored. A note sent but missing
    // from that row means Xano dropped it (the endpoint has no `note`
    // input, or the table has no `note` column) — say so instead of
    // letting the dialog report a clean save.
    const noteNotSaved =
      note !== "" && created.some((r) => (r.note ?? "").trim() !== note);
    return NextResponse.json(
      { created, failed, noteNotSaved },
      { status: 201 }
    );
  } catch (err) {
    return handleAdminError(err);
  }
}

export const GET = withServerTiming(handleGET);
