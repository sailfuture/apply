"use client";

import { Fragment, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import useSWR from "swr";
import { toast } from "sonner";
import {
  Bell,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock,
  List,
  Loader2,
  MapPin,
  Pencil,
  Plus,
  RefreshCw,
  Settings2,
  Trash2,
} from "lucide-react";
import {
  EventUpsertDialog,
  TimeSelect,
  eventColor,
  parseDate,
} from "@/components/admin/event-upsert-dialog";
import { EventReminderDialog } from "@/components/admin/event-reminder-dialog";
import { formatSchoolTime } from "@/lib/school-calendar";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { adminFetcher } from "@/lib/admin-fetcher";
import {
  DEFAULT_HANDOFF_MINUTES,
  NEW_SEASON_ID,
  autoSeasonName,
  canBeChangeover,
  canSpanRange,
  changeoverPartners,
  checkSeasonChain,
  daysBetweenIso,
  isAutoSeasonName,
  previewSeasonSave,
  seasonAmOf,
  seasonDayAvailability,
  seasonHandoffOf,
  seasonPmOf,
  seasonSpans,
  suggestSeasonRange,
} from "@/lib/season-days";
import {
  RangeCalendar,
  type RangeCalendarDayInfo,
} from "@/components/admin/range-calendar";
import { cn } from "@/lib/utils";
import type { SchoolCalendarResponse } from "@/app/api/admin/school-calendar/route";
import type { SeasonSyncResponse } from "@/app/api/admin/academic-seasons/sync/route";
import type {
  XanoAcademicSeason,
  XanoAcademicTerm,
  XanoSchoolCalendarDay,
  XanoSchoolCalendarEvent,
} from "@/lib/xano";

/**
 * Settings → Calendar. Full-viewport month calendar over the year's
 * `school_calendar` day rows (School / Weekend / Break, externship vs
 * internship rotation, holidays, term boundaries). Styled like a
 * calendar app: Today + chevron nav with a large month title, a
 * "New event" dialog top-right, seamless hairline grid whose rows
 * stretch to fill the viewport, and event chips inside day cells.
 * Clicking a day opens the editor sheet, which also manages that
 * day's events (`school_calendar_events`: title, time, location,
 * event-type color, mandatory, parent-volunteer-hours credit).
 *
 * Term chips (real names + ranges from `registration_academic_terms`)
 * jump the month view to a term and dim days outside it. The Events
 * button opens a sheet streaming every event chronologically (term
 * chips filter it; rows open the day editor on top). The Terms &
 * seasons overlay is a table view with full CRUD over
 * `registration_academic_terms` / `registration_academic_seasons` —
 * season dates aren't columns, they derive from the calendar day rows
 * assigned via `seasons_id` (the season editor stamps a date range).
 * A changeover date belongs to two seasons — the outgoing one until
 * `season_handoff`, the incoming one (`seasons_id_pm`) after — and
 * shows as an amber "S1→S2" badge.
 * The year comes from the top-bar year picker; ordinal "Term N"
 * labels remain the fallback for `terms_id`s the terms table doesn't
 * know.
 */

const DAY_TYPES = ["School", "Weekend", "Break"] as const;
const WORK_TYPES = [
  { value: "", label: "None" },
  { value: "Externship", label: "Externship" },
  { value: "Internship", label: "Internship" },
] as const;

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Local Date → "YYYY-MM-DD" (`toISOString` would shift to UTC and
 *  report the wrong day in the evening for US timezones). */
function localIso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate()
  ).padStart(2, "0")}`;
}

function monthKeyOf(iso: string): string {
  return iso.slice(0, 7); // YYYY-MM
}

function monthLabel(key: string): string {
  const [y, m] = key.split("-").map(Number);
  return new Date(y, (m ?? 1) - 1, 1).toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
  });
}

function fmtShortDate(iso: string): string {
  return parseDate(iso).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
}

function agendaDateLabel(iso: string): string {
  return parseDate(iso).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

/* ── Season changeover days ───────────────────────────────────────── */

/** Minutes past midnight (10:30am = 630) → "10:30 AM", "" when 0. */
function fmtMinutes(minutes: number | null | undefined): string {
  const m = Number(minutes) || 0;
  if (m <= 0) return "";
  const d = new Date(2000, 0, 1, Math.floor(m / 60), m % 60);
  return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

/** Minutes past midnight ⇄ the "HH:MM" strings `TimeSelect` speaks. */
function minutesToTimeInput(minutes: number | null | undefined): string {
  const m = Number(minutes) || 0;
  if (m <= 0) return "";
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(
    m % 60
  ).padStart(2, "0")}`;
}

function timeInputToMinutes(hhmm: string): number {
  if (!hhmm) return 0;
  const [hh, mm] = hhmm.split(":").map(Number);
  const m = (hh || 0) * 60 + (mm || 0);
  return m > 0 && m < 24 * 60 ? m : 0;
}

/** Both seasons on a day, in order: `am` holds it (until `handoff`
 *  when `pm` is set), `pm` takes over. Null when unassigned. */
interface DaySeasons {
  am: { code: string; name: string } | null;
  pm: { code: string; name: string } | null;
  /** Minutes past midnight; 0 when the changeover time is unset. */
  handoff: number;
}

function daySeasons(
  day: XanoSchoolCalendarDay,
  badge: Map<number, { code: string; name: string }>
): DaySeasons | null {
  const am = seasonAmOf(day);
  const pm = seasonPmOf(day);
  if (!am && !pm) return null;
  return {
    am: am ? (badge.get(am) ?? null) : null,
    pm: pm ? (badge.get(pm) ?? null) : null,
    handoff: seasonHandoffOf(day),
  };
}

/** A season's span as derived from its day rows — the seasons table
 *  has no date columns of its own. */
interface SeasonInfo {
  start: string;
  end: string;
  total: number;
  school: number;
  /** The season starts mid-way through `start` (the previous season
   *  holds that morning) / ends mid-way through `end`. */
  sharedStart: boolean;
  sharedEnd: boolean;
  /** Changeover times on those days, minutes past midnight; 0 unset. */
  startHandoff: number;
  endHandoff: number;
}

/** "Season 1", or "Season 1 → Season 2 (10:30 AM)" on a changeover. */
function seasonSummary(s: DaySeasons | null): string {
  if (!s) return "";
  const am = s.am?.name ?? "";
  if (!s.pm) return am;
  const at = fmtMinutes(s.handoff);
  return `${am || "—"} → ${s.pm.name}${at ? ` (${at})` : ""}`;
}

export default function SchoolCalendarPage() {
  const searchParams = useSearchParams();
  const yearId = searchParams.get("yearId");

  const key = yearId ? `/api/admin/school-calendar?yearId=${yearId}` : null;
  const { data, isLoading, error, mutate } = useSWR<SchoolCalendarResponse>(
    key,
    adminFetcher
  );

  const days = useMemo(() => data?.days ?? [], [data]);
  const events = useMemo(() => data?.events ?? [], [data]);
  const terms = useMemo(() => data?.terms ?? [], [data]);
  const seasons = useMemo(() => data?.seasons ?? [], [data]);

  const dayByDate = useMemo(
    () => new Map(days.map((d) => [d.date, d])),
    [days]
  );
  const eventsByDay = useMemo(() => {
    const m = new Map<number, XanoSchoolCalendarEvent[]>();
    for (const e of events) {
      const list = m.get(Number(e.school_calendar_id)) ?? [];
      list.push(e);
      m.set(Number(e.school_calendar_id), list);
    }
    for (const list of m.values()) {
      list.sort((a, b) => (a.start_time ?? 0) - (b.start_time ?? 0));
    }
    return m;
  }, [events]);

  /** terms_id → display name. Real names from the academic-terms
   *  table when available, ordinal "Term N" fallback for ids the
   *  table doesn't know (legacy calendars). */
  const termLabel = useMemo(() => {
    const byId = new Map(terms.map((t) => [t.id, t.term_name]));
    const seen: number[] = [];
    for (const d of days) {
      if (d.terms_id > 0 && !seen.includes(d.terms_id)) seen.push(d.terms_id);
    }
    const m = new Map<number, string>();
    seen.forEach((id, i) => m.set(id, byId.get(id) ?? `Term ${i + 1}`));
    return m;
  }, [days, terms]);

  /** season id → ordinal badge ("S1"…) + full name, in table order —
   *  shown on day cells for days assigned to a season (both slots:
   *  a changeover date shows "S1→S2"). */
  const seasonBadge = useMemo(() => {
    const m = new Map<number, { code: string; name: string }>();
    seasons.forEach((s, i) =>
      m.set(s.id, { code: `S${i + 1}`, name: s.name })
    );
    return m;
  }, [seasons]);

  const months = useMemo(() => {
    const seen: string[] = [];
    for (const d of days) {
      const k = monthKeyOf(d.date);
      if (!seen.includes(k)) seen.push(k);
    }
    return seen;
  }, [days]);

  const [monthIdx, setMonthIdx] = useState<number | null>(null);
  // Default to the current month when it's inside the school year,
  // else the first month. Derived lazily so the data can load first.
  const effectiveMonthIdx = useMemo(() => {
    if (monthIdx !== null && monthIdx >= 0 && monthIdx < months.length) {
      return monthIdx;
    }
    const nowKey = monthKeyOf(localIso(new Date()));
    const idx = months.indexOf(nowKey);
    return idx >= 0 ? idx : 0;
  }, [monthIdx, months]);
  const monthKey = months[effectiveMonthIdx] ?? null;

  const [selectedDayId, setSelectedDayId] = useState<number | null>(null);
  const selectedDay = useMemo(
    () => days.find((d) => d.id === selectedDayId) ?? null,
    [days, selectedDayId]
  );

  const [eventsOpen, setEventsOpen] = useState(false);
  const [termFilter, setTermFilter] = useState<number | "all">("all");
  const [termsOpen, setTermsOpen] = useState(false);
  const [syncingGoogle, setSyncingGoogle] = useState(false);

  /** Backfill/repair push of every event onto the shared school
   *  Google Calendar. Idempotent server-side (deterministic Google
   *  event ids), so clicking twice can't duplicate anything. */
  async function syncGoogle() {
    if (syncingGoogle) return;
    setSyncingGoogle(true);
    try {
      const res = await fetch("/api/admin/school-calendar/events/sync", {
        method: "POST",
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(data?.error ?? `Sync failed (${res.status})`);
      }
      const pushed = Number(data?.pushed) || 0;
      const failedCount = Number(data?.failed) || 0;
      const skipped = Number(data?.skipped) || 0;
      if (failedCount > 0) {
        // Google's own words, not "check the server logs" — the
        // reason is almost always one fixable thing (calendar shared
        // read-only, wrong calendar id) and the admin can only act on
        // it if they can see it.
        toast.warning(
          `Pushed ${pushed} event${pushed === 1 ? "" : "s"}, ${failedCount} failed${
            data?.aborted ? " (stopped early — same error repeating)" : ""
          }.`,
          {
            description: data?.firstError ?? undefined,
            duration: 15000,
          }
        );
      } else {
        toast.success(
          `Google Calendar is up to date — ${pushed} event${pushed === 1 ? "" : "s"} pushed.`,
          {
            description:
              skipped > 0
                ? `${skipped} event${skipped === 1 ? "" : "s"} skipped — their calendar day no longer exists.`
                : undefined,
          }
        );
      }
    } catch (err) {
      console.error("Google Calendar sync failed:", err);
      toast.error("Couldn't sync to Google Calendar.", {
        description:
          err instanceof Error ? err.message : "Unknown error.",
        duration: 15000,
      });
    } finally {
      setSyncingGoogle(false);
    }
  }
  /** Event picked for an SMS reminder (from the day sheet or the
   *  events sheet) — the event plus its day's date. Opens the shared
   *  EventReminderDialog, which texts every textable enrolled family
   *  through the group-blast route. */
  const [remindTarget, setRemindTarget] = useState<{
    event: XanoSchoolCalendarEvent;
    date: string;
  } | null>(null);

  /** Term chip click — filter (agenda) and jump the month view to the
   *  term's first month. */
  function selectTerm(t: XanoAcademicTerm) {
    setTermFilter(t.id);
    const startIso =
      t.start_date ?? days.find((d) => d.terms_id === t.id)?.date ?? null;
    if (startIso) {
      const idx = months.indexOf(monthKeyOf(startIso));
      if (idx >= 0) setMonthIdx(idx);
    }
  }

  /** When a term is selected, month-view days outside its date range
   *  dim so the term's span pops. Only possible when the term has
   *  dates. */
  const activeTermRange = useMemo(() => {
    if (termFilter === "all") return null;
    const t = terms.find((x) => x.id === termFilter);
    return t?.start_date && t?.end_date
      ? { start: t.start_date, end: t.end_date }
      : null;
  }, [termFilter, terms]);


  // Month grid cells — leading blanks so the 1st lands on its weekday,
  // trailing blanks so the grid is a clean rectangle of full weeks
  // (rows share the viewport height equally, so ragged rows would
  // stretch oddly).
  const cells = useMemo(() => {
    if (!monthKey) return [];
    const [y, m] = monthKey.split("-").map(Number);
    const first = new Date(y, (m ?? 1) - 1, 1);
    const daysInMonth = new Date(y, m ?? 1, 0).getDate();
    const out: Array<{ date: string; day: XanoSchoolCalendarDay | null } | null> =
      [];
    for (let i = 0; i < first.getDay(); i++) out.push(null);
    for (let d = 1; d <= daysInMonth; d++) {
      const iso = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      out.push({ date: iso, day: dayByDate.get(iso) ?? null });
    }
    while (out.length % 7 !== 0) out.push(null);
    return out;
  }, [monthKey, dayByDate]);

  const weekCount = Math.max(1, cells.length / 7);
  const todayIso = localIso(new Date());
  const todayMonthIdx = months.indexOf(monthKeyOf(todayIso));

  return (
    <div className="flex h-[calc(100dvh-3.5rem)] flex-col gap-4 p-6">
      {/* Toolbar — Today · ‹ › · month title on the left; actions on
          the right. The month label doubles as the page heading,
          calendar-app style. */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1">
          <Button
            variant="outline"
            size="sm"
            className="mr-1 bg-white"
            disabled={todayMonthIdx < 0 || todayMonthIdx === effectiveMonthIdx}
            onClick={() => setMonthIdx(todayMonthIdx)}
          >
            Today
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="size-8 p-0"
            disabled={effectiveMonthIdx <= 0}
            onClick={() => setMonthIdx(effectiveMonthIdx - 1)}
            aria-label="Previous month"
          >
            <ChevronLeft className="size-4" />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="size-8 p-0"
            disabled={effectiveMonthIdx >= months.length - 1}
            onClick={() => setMonthIdx(effectiveMonthIdx + 1)}
            aria-label="Next month"
          >
            <ChevronRight className="size-4" />
          </Button>
          <h1 className="ml-2 text-xl font-semibold tracking-tight">
            {monthKey ? monthLabel(monthKey) : "Calendar"}
          </h1>
        </div>
        {/* Actions stay pinned to the right edge — `ml-auto` +
            `justify-end` so they hold that edge even when the row
            wraps on a narrow viewport. */}
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          <Button
            variant="outline"
            size="sm"
            // Fixed width: the label swaps to "Syncing…" mid-request,
            // and letting the button resize shunted every control to
            // its right sideways on each click.
            className="w-[122px] shrink-0 bg-white"
            disabled={syncingGoogle}
            onClick={() => void syncGoogle()}
            title="Push every event to the school Google Calendar"
          >
            <RefreshCw
              className={cn("size-3.5 mr-1.5", syncingGoogle && "animate-spin")}
            />
            {syncingGoogle ? "Syncing…" : "Sync Google"}
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="bg-white"
            disabled={!yearId}
            onClick={() => setEventsOpen(true)}
          >
            <List className="size-3.5 mr-1.5" />
            Events
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="bg-white"
            disabled={!yearId}
            onClick={() => setTermsOpen(true)}
          >
            <Settings2 className="size-3.5 mr-1.5" />
            Terms &amp; seasons
          </Button>
          <NewEventDialog
            days={days}
            dayByDate={dayByDate}
            monthKey={monthKey}
            todayIso={todayIso}
            onCreated={() => void mutate()}
          />
        </div>
      </div>

      {/* Term chips — jump the month view to a term's start and dim
          days outside its range. */}
      {terms.length > 0 ? (
        <TermChipRow
          terms={terms}
          value={termFilter}
          onAll={() => setTermFilter("all")}
          onTerm={selectTerm}
        />
      ) : null}

      {error ? (
        <div className="rounded-lg border border-border bg-muted/30 p-4 text-sm text-muted-foreground">
          Failed to load the calendar:{" "}
          {error instanceof Error ? error.message : "unknown error"}
        </div>
      ) : null}

      {!yearId ? (
        <div className="flex min-h-0 flex-1 items-center justify-center rounded-lg border bg-white p-6 text-center text-sm text-muted-foreground">
          Pick a school year above to view its calendar.
        </div>
      ) : isLoading && days.length === 0 ? (
        <div className="flex min-h-0 flex-1 items-center justify-center rounded-lg border bg-white">
          <Loader2 className="size-5 animate-spin text-muted-foreground" />
        </div>
      ) : days.length === 0 ? (
        <div className="flex min-h-0 flex-1 items-center justify-center rounded-lg border bg-white p-6 text-center text-sm text-muted-foreground">
          No calendar has been generated for this school year yet.
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border bg-white">
          {/* Weekday header */}
          <div className="grid shrink-0 grid-cols-7 border-b">
            {WEEKDAYS.map((w) => (
              <div
                key={w}
                className="py-2 text-center text-xs font-medium text-muted-foreground"
              >
                {w}
              </div>
            ))}
          </div>
          {/* Month grid — a seamless hairline grid whose rows split the
              remaining viewport height equally, so the calendar always
              fills the page regardless of 4-, 5-, or 6-week months. */}
          <div
            className="grid min-h-0 flex-1 grid-cols-7"
            style={{
              gridTemplateRows: `repeat(${weekCount}, minmax(0, 1fr))`,
            }}
          >
            {cells.map((cell, i) => {
              // Hairline separators: right edge on all but the last
              // column, bottom edge on all but the last row.
              const edge = cn(
                i % 7 !== 6 && "border-r",
                i < cells.length - 7 && "border-b"
              );
              if (cell === null) {
                return (
                  <div key={`blank-${i}`} className={cn("bg-muted/20", edge)} />
                );
              }
              return (
                <DayCell
                  key={cell.date}
                  date={cell.date}
                  day={cell.day}
                  events={
                    cell.day ? (eventsByDay.get(cell.day.id) ?? []) : []
                  }
                  termLabel={
                    cell.day
                      ? (termLabel.get(cell.day.terms_id) ?? "")
                      : ""
                  }
                  season={
                    cell.day ? daySeasons(cell.day, seasonBadge) : null
                  }
                  isToday={cell.date === todayIso}
                  dimmed={
                    activeTermRange !== null &&
                    (cell.date < activeTermRange.start ||
                      cell.date > activeTermRange.end)
                  }
                  className={edge}
                  onOpen={() => cell.day && setSelectedDayId(cell.day.id)}
                />
              );
            })}
          </div>
        </div>
      )}

      {/* Day editor + events sheet — keyed by day id so drafts reset
          cleanly when a different day opens. */}
      {selectedDay ? (
        <DaySheet
          key={selectedDay.id}
          day={selectedDay}
          days={days}
          events={eventsByDay.get(selectedDay.id) ?? []}
          termLabel={termLabel.get(selectedDay.terms_id) ?? ""}
          seasonName={seasonSummary(daySeasons(selectedDay, seasonBadge))}
          onClose={() => setSelectedDayId(null)}
          onChanged={() => void mutate()}
          onRemind={(event) =>
            setRemindTarget({ event, date: selectedDay.date })
          }
        />
      ) : null}

      {/* All-events stream — right-hand sheet; clicking a row opens
          a details modal with prev/next navigation. */}
      {eventsOpen ? (
        <EventsSheet
          days={days}
          events={events}
          terms={terms}
          termLabel={termLabel}
          onClose={() => setEventsOpen(false)}
          onChanged={() => void mutate()}
          onRemind={(event, date) => setRemindTarget({ event, date })}
        />
      ) : null}

      {/* Event SMS reminder (shared with the Volunteer Hours page) */}
      {remindTarget ? (
        <EventReminderDialog
          key={remindTarget.event.id}
          yearId={Number(yearId) || 0}
          event={{ ...remindTarget.event, date: remindTarget.date }}
          onDone={() => setRemindTarget(null)}
        />
      ) : null}

      {/* Terms & seasons management */}
      {termsOpen ? (
        <TermsSeasonsDialog
          yearId={Number(yearId) || 0}
          terms={terms}
          seasons={seasons}
          days={days}
          onClose={() => setTermsOpen(false)}
          // Awaited by the dialog's save paths; a refetch that fails
          // already surfaces through the page's own error state, so it
          // mustn't reject into them.
          onChanged={() => mutate().catch(() => undefined)}
        />
      ) : null}
    </div>
  );
}

/** Shared term filter chips — "All terms" + one chip per term with
 *  its date range. */
function TermChipRow({
  terms,
  value,
  onAll,
  onTerm,
  className,
  showRanges = true,
}: {
  terms: XanoAcademicTerm[];
  value: number | "all";
  onAll: () => void;
  onTerm: (t: XanoAcademicTerm) => void;
  className?: string;
  /** The events sheet hides the date ranges (names only). */
  showRanges?: boolean;
}) {
  // Same Button primitive as the toolbar above rather than bespoke
  // pills: outline + white for the unselected ones (identical to
  // Today / Events / Terms & seasons) and the filled default for the
  // selected one (New event). The row used to be the only place on the
  // page with its own button shape, which made a filter read like a
  // different kind of control than everything around it.
  return (
    <div className={cn("flex flex-wrap items-center gap-2", className)}>
      <Button
        type="button"
        size="sm"
        variant={value === "all" ? "default" : "outline"}
        aria-pressed={value === "all"}
        onClick={onAll}
        className={cn(value !== "all" && "bg-white")}
      >
        All terms
      </Button>
      {terms.map((t) => {
        const on = value === t.id;
        const range =
          showRanges && t.start_date && t.end_date
            ? `${fmtShortDate(t.start_date)} – ${fmtShortDate(t.end_date)}`
            : "";
        return (
          <Button
            key={t.id}
            type="button"
            size="sm"
            variant={on ? "default" : "outline"}
            aria-pressed={on}
            title={range}
            onClick={() => onTerm(t)}
            className={cn(!on && "bg-white")}
          >
            {t.term_name}
            {range ? (
              <span
                className={cn(
                  "ml-1.5 font-normal",
                  on ? "text-primary-foreground/70" : "text-muted-foreground"
                )}
              >
                {range}
              </span>
            ) : null}
          </Button>
        );
      })}
    </div>
  );
}

/**
 * Right-hand sheet listing every event on the year's calendar,
 * oldest first, grouped by day with sticky date headers. Term chips
 * filter the stream; clicking a row opens that day's editor sheet on
 * top of this one.
 */
function EventsSheet({
  days,
  events,
  terms,
  termLabel,
  onClose,
  onChanged,
  onRemind,
}: {
  days: XanoSchoolCalendarDay[];
  events: XanoSchoolCalendarEvent[];
  terms: XanoAcademicTerm[];
  termLabel: Map<number, string>;
  onClose: () => void;
  onChanged: () => void;
  /** Opens the SMS reminder dialog for one event. */
  onRemind: (event: XanoSchoolCalendarEvent, date: string) => void;
}) {
  const [filter, setFilter] = useState<number | "all">("all");

  const groups = useMemo(() => {
    const dayById = new Map(days.map((d) => [d.id, d]));
    const rows: Array<{
      e: XanoSchoolCalendarEvent;
      day: XanoSchoolCalendarDay;
    }> = [];
    for (const e of events) {
      const day = dayById.get(Number(e.school_calendar_id));
      if (!day) continue;
      if (filter !== "all" && day.terms_id !== filter) continue;
      rows.push({ e, day });
    }
    rows.sort(
      (a, b) =>
        a.day.date.localeCompare(b.day.date) ||
        (a.e.start_time ?? 0) - (b.e.start_time ?? 0)
    );
    const out: Array<{
      date: string;
      day: XanoSchoolCalendarDay;
      items: XanoSchoolCalendarEvent[];
    }> = [];
    for (const r of rows) {
      const last = out[out.length - 1];
      if (last && last.date === r.day.date) last.items.push(r.e);
      else out.push({ date: r.day.date, day: r.day, items: [r.e] });
    }
    return out;
  }, [days, events, filter]);

  /** Flattened display-ordered rows — the detail modal's prev/next
   *  arrows walk this list. */
  const flat = useMemo(
    () => groups.flatMap((g) => g.items.map((e) => ({ e, day: g.day }))),
    [groups]
  );
  const idxById = useMemo(
    () => new Map(flat.map((r, i) => [r.e.id, i])),
    [flat]
  );
  const [detailIdx, setDetailIdx] = useState<number | null>(null);
  const detail = detailIdx !== null ? (flat[detailIdx] ?? null) : null;
  const [editTarget, setEditTarget] = useState<{
    event: XanoSchoolCalendarEvent;
    date: string;
  } | null>(null);

  return (
    <>
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent
        side="right"
        className="flex w-full flex-col gap-0 p-0 sm:max-w-2xl"
      >
        <SheetHeader className="border-b px-4 py-3">
          <SheetTitle className="text-base">Events</SheetTitle>
          <SheetDescription className="text-xs">
            Every event on this year&rsquo;s calendar. Click one for its
            details.
          </SheetDescription>
        </SheetHeader>
        {terms.length > 0 ? (
          <TermChipRow
            terms={terms}
            value={filter}
            onAll={() => setFilter("all")}
            onTerm={(t) => setFilter(t.id)}
            className="border-b px-4 py-2.5"
            showRanges={false}
          />
        ) : null}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {groups.length === 0 ? (
            <div className="flex h-full items-center justify-center p-6 text-center text-sm text-muted-foreground">
              No events{filter !== "all" ? " in this term" : ""} yet —
              use New event to add one.
            </div>
          ) : (
            groups.map((g) => (
              <div key={g.date}>
                <div className="sticky top-0 z-10 flex items-center justify-between border-b bg-muted/60 px-4 py-1.5 backdrop-blur">
                  <span className="text-xs font-semibold">
                    {agendaDateLabel(g.date)}
                  </span>
                  <span className="text-[11px] text-muted-foreground">
                    {termLabel.get(g.day.terms_id) ?? ""}
                  </span>
                </div>
                <ul className="divide-y">
                  {g.items.map((e) => {
                    const c = eventColor(e.color);
                    return (
                      <li key={e.id}>
                        <button
                          type="button"
                          onClick={() =>
                            setDetailIdx(idxById.get(e.id) ?? null)
                          }
                          className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-muted/40"
                        >
                          <span
                            className={cn(
                              "size-2.5 shrink-0 rounded-full",
                              c ? c.dot : "bg-slate-300"
                            )}
                          />
                          {/* Name leads — it's what you're scanning
                              for. Title · badges · location on ONE
                              truncating line. */}
                          <span className="min-w-0 flex-1 truncate text-sm">
                            <span className="font-medium">{e.title}</span>
                            {e.mandatory ? (
                              <span className="ml-1.5 rounded-full border border-red-200 bg-red-50 px-1.5 py-px text-[10px] font-medium uppercase tracking-wide text-red-700 align-middle">
                                Mandatory
                              </span>
                            ) : null}
                            {e.parent_volunteer_hours ? (
                              <span className="ml-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-1.5 py-px text-[10px] font-medium uppercase tracking-wide text-emerald-700 align-middle">
                                {e.volunteer_hour_total || 0} vol hrs
                              </span>
                            ) : null}
                            {e.location ? (
                              <span className="text-muted-foreground">
                                {" "}
                                · <MapPin className="inline size-3" />{" "}
                                {e.location}
                              </span>
                            ) : null}
                          </span>
                          {/* Time trails the name, right-aligned in a
                              fixed-width nowrap column so ranges never
                              wrap and the times still line up down the
                              list. The category label that used to sit
                              here is gone — the colored dot already
                              carries it without spending a column. */}
                          <span className="w-40 shrink-0 whitespace-nowrap text-right text-xs tabular-nums text-muted-foreground">
                            {e.start_time
                              ? `${formatSchoolTime(e.start_time)}${
                                  e.end_time
                                    ? ` – ${formatSchoolTime(e.end_time)}`
                                    : ""
                                }`
                              : "All day"}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))
          )}
        </div>
      </SheetContent>
    </Sheet>

    {/* Event details modal — ← → (buttons or arrow keys) walk the
        filtered list without leaving the modal. */}
    {detail ? (
      <Dialog open onOpenChange={(o) => !o && setDetailIdx(null)}>
        <DialogContent
          className="sm:max-w-md"
          onKeyDown={(ev) => {
            if (ev.key === "ArrowLeft" && detailIdx !== null && detailIdx > 0) {
              setDetailIdx(detailIdx - 1);
            }
            if (
              ev.key === "ArrowRight" &&
              detailIdx !== null &&
              detailIdx < flat.length - 1
            ) {
              setDetailIdx(detailIdx + 1);
            }
          }}
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 pr-6">
              <span
                className={cn(
                  "size-2.5 shrink-0 rounded-full",
                  eventColor(detail.e.color)?.dot ?? "bg-slate-300"
                )}
                aria-hidden
              />
              <span className="min-w-0 truncate">{detail.e.title}</span>
            </DialogTitle>
            <DialogDescription>
              {termLabel.get(detail.day.terms_id) ?? "—"} · event{" "}
              {(detailIdx ?? 0) + 1} of {flat.length}
            </DialogDescription>
          </DialogHeader>
          {/* Keyed by event so arrow navigation fades the body in. */}
          <div
            key={detail.e.id}
            className="animate-in fade-in-0 space-y-2 duration-150"
          >
            <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <CalendarDays className="size-3.5 shrink-0" />
              {fmtMedDate(detail.day.date)}
            </p>
            <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <Clock className="size-3.5 shrink-0" />
              {detail.e.start_time
                ? `${formatSchoolTime(detail.e.start_time)}${
                    detail.e.end_time
                      ? ` – ${formatSchoolTime(detail.e.end_time)}`
                      : ""
                  }`
                : "All day"}
            </p>
            {detail.e.location ? (
              <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
                <MapPin className="size-3.5 shrink-0" />
                <span className="truncate">{detail.e.location}</span>
              </p>
            ) : null}
            {detail.e.description ? (
              <p className="whitespace-pre-wrap text-sm text-muted-foreground">
                {detail.e.description}
              </p>
            ) : null}
            {eventColor(detail.e.color) ||
            detail.e.mandatory ||
            detail.e.parent_volunteer_hours ? (
              <p className="flex flex-wrap items-center gap-1.5 pt-0.5">
                {(() => {
                  const c = eventColor(detail.e.color);
                  return c ? (
                    <span
                      className={cn(
                        "rounded-full px-2 py-0.5 text-[10px] font-medium",
                        c.chip
                      )}
                    >
                      {c.label}
                    </span>
                  ) : null;
                })()}
                {detail.e.mandatory ? (
                  <span className="rounded-full border border-red-200 bg-red-50 px-1.5 py-px text-[10px] font-medium uppercase tracking-wide text-red-700">
                    Mandatory
                  </span>
                ) : null}
                {detail.e.parent_volunteer_hours ? (
                  <span className="rounded-full border border-emerald-200 bg-emerald-50 px-1.5 py-px text-[10px] font-medium uppercase tracking-wide text-emerald-700">
                    {detail.e.volunteer_hour_total || 0} vol hrs
                  </span>
                ) : null}
              </p>
            ) : null}
          </div>
          <DialogFooter className="flex-row items-center justify-between border-t pt-3 sm:justify-between">
            <div className="flex items-center gap-1">
              <Button
                variant="outline"
                size="sm"
                className="size-8 bg-white p-0"
                disabled={detailIdx === null || detailIdx <= 0}
                onClick={() =>
                  detailIdx !== null && setDetailIdx(detailIdx - 1)
                }
                aria-label="Previous event"
              >
                <ChevronLeft className="size-4" />
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="size-8 bg-white p-0"
                disabled={
                  detailIdx === null || detailIdx >= flat.length - 1
                }
                onClick={() =>
                  detailIdx !== null && setDetailIdx(detailIdx + 1)
                }
                aria-label="Next event"
              >
                <ChevronRight className="size-4" />
              </Button>
            </div>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                className="bg-white"
                onClick={() => onRemind(detail.e, detail.day.date)}
              >
                <Bell className="size-3.5 mr-1" />
                Send SMS
              </Button>
              <Button
                size="sm"
                onClick={() =>
                  setEditTarget({ event: detail.e, date: detail.day.date })
                }
              >
                <Pencil className="size-3.5 mr-1" />
                Edit
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    ) : null}

    {/* Edit from the details modal — shared upsert dialog. */}
    {editTarget ? (
      <EventUpsertDialog
        days={days}
        existing={editTarget}
        onDone={(saved) => {
          setEditTarget(null);
          if (saved) onChanged();
        }}
      />
    ) : null}
    </>
  );
}

/**
 * The grid's own markers — season, work rotation, term boundaries.
 *
 * Deliberately colourless: in a day cell colour means an event, and
 * when the chrome was coloured too (teal seasons, indigo externships,
 * orange internships, emerald boundaries) a month of school days read
 * as noise with the actual events lost inside it. A white chip on a
 * ring stays legible on every cell background the grid uses.
 */
const DAY_MARKER =
  "rounded-full bg-white px-1.5 py-px text-[9px] font-semibold uppercase tracking-wide text-neutral-600 ring-1 ring-inset ring-neutral-300";

function DayCell({
  date,
  day,
  events,
  termLabel,
  season,
  isToday,
  dimmed,
  className,
  onOpen,
}: {
  date: string;
  day: XanoSchoolCalendarDay | null;
  events: XanoSchoolCalendarEvent[];
  termLabel: string;
  /** Ordinal season badges ("S1") + full names for the day — two of
   *  them when it's a changeover date. Null when unassigned. */
  season: DaySeasons | null;
  isToday: boolean;
  /** True when a term filter is active and this day falls outside its
   *  date range — the cell fades so the term's span pops. */
  dimmed: boolean;
  className?: string;
  onOpen: () => void;
}) {
  const num = Number(date.slice(8));
  if (!day) {
    // A month-edge day outside the school year's generated range.
    return (
      <div
        className={cn(
          "p-1.5 text-xs tabular-nums text-muted-foreground/40",
          className
        )}
      >
        {num}
      </div>
    );
  }
  const isBreak = day.type === "Break" || day.break;
  const isWeekend = day.type === "Weekend";
  // Trim — clearing the rotation stores the " " sentinel (Xano edits
  // drop empty strings), which must read as "none".
  const workType = (day.work_type ?? "").trim();
  const boundaries: string[] = [];
  if (day.first_day_term) boundaries.push(`${termLabel || "Term"} starts`);
  if (day.last_day_term) boundaries.push(`${termLabel || "Term"} ends`);
  if (day.first_day_extern_term) boundaries.push("Externship starts");
  if (day.last_day_extern_term) boundaries.push("Externship ends");
  if (day.first_day_intern_term) boundaries.push("Internship starts");
  if (day.last_day_intern_term) boundaries.push("Internship ends");

  // How many event chips fit varies with viewport height — cap at 3
  // and summarize the rest; the day sheet lists them all.
  const MAX_CHIPS = 3;
  const shown = events.slice(0, MAX_CHIPS);
  const extra = events.length - shown.length;

  return (
    <button
      type="button"
      onClick={onOpen}
      title={[
        `${day.day_of_week} · ${day.type}${workType ? ` · ${workType}` : ""}`,
        seasonSummary(season),
        day.holiday ? "Holiday" : "",
        ...boundaries,
        ...events.map((e) =>
          e.start_time ? `${formatSchoolTime(e.start_time)} ${e.title}` : e.title
        ),
      ]
        .filter(Boolean)
        .join("\n")}
      className={cn(
        "flex h-full min-h-0 flex-col gap-1 overflow-hidden p-1.5 text-left text-xs transition-colors",
        isBreak
          ? "bg-muted hover:bg-muted/80"
          : isWeekend
            ? "bg-muted/50 text-muted-foreground hover:bg-muted/70"
            : "bg-white hover:bg-muted/40",
        // Today is the one cell that has to find you across a whole
        // month, so the square fills rather than ringing the date
        // alone — and takes its text back from the weekend styling
        // when today happens to be a Saturday.
        isToday &&
          "bg-neutral-300 text-foreground ring-1 ring-inset ring-neutral-500 hover:bg-neutral-300/80",
        dimmed && "opacity-40 hover:opacity-70",
        className
      )}
    >
      <span className="flex shrink-0 items-center justify-between">
        <span
          className={cn(
            "font-medium tabular-nums",
            isToday &&
              "flex size-6 -m-0.5 items-center justify-center rounded-full bg-foreground text-background"
          )}
        >
          {num}
        </span>
        <span className="flex items-center gap-1">
          {day.holiday ? (
            <span
              className="size-2 rounded-full bg-neutral-500"
              aria-label="Holiday"
            />
          ) : null}
          {season ? (
            <span
              title={seasonSummary(season)}
              // A changeover date carries both seasons; the arrow in
              // the label says so, so it needs no colour of its own.
              className={cn(DAY_MARKER, "px-1")}
            >
              {season.pm
                ? `${season.am?.code ?? "—"}→${season.pm.code}`
                : (season.am?.code ?? "")}
            </span>
          ) : null}
          {workType === "Externship" ? (
            <span className={DAY_MARKER}>Extern</span>
          ) : workType === "Internship" ? (
            <span className={DAY_MARKER}>Intern</span>
          ) : null}
        </span>
      </span>
      {/* Events — larger single-line chips; long titles truncate
          instead of wrapping so every chip stays one row. */}
      {shown.length > 0 ? (
        <span className="flex min-h-0 flex-col gap-1 overflow-hidden">
          {shown.map((e) => {
            const c = eventColor(e.color);
            return (
              <span
                key={e.id}
                className={cn(
                  "block shrink-0 truncate whitespace-nowrap rounded-md px-2 py-1 text-xs font-medium leading-4",
                  c ? c.chip : "bg-slate-200/70 text-slate-800"
                )}
              >
                {e.start_time ? (
                  <span className="tabular-nums">
                    {formatSchoolTime(e.start_time)}{" "}
                  </span>
                ) : null}
                {e.title}
              </span>
            );
          })}
          {extra > 0 ? (
            <span className="shrink-0 px-1 text-[10px] font-medium text-muted-foreground">
              +{extra} more
            </span>
          ) : null}
        </span>
      ) : null}
      {/* Day notices (term/rotation boundaries) — footer bubbles
          styled like the event chips, pinned to the cell bottom so
          they never push events around. */}
      {boundaries.length > 0 ? (
        <span className="mt-auto flex min-h-0 shrink-0 flex-col gap-1 overflow-hidden pt-0.5">
          {boundaries.slice(0, 2).map((b) => (
            <span
              key={b}
              className="block shrink-0 truncate whitespace-nowrap rounded-md bg-white px-2 py-1 text-xs font-medium leading-4 text-neutral-600 ring-1 ring-inset ring-neutral-300"
            >
              {b}
            </span>
          ))}
        </span>
      ) : null}
    </button>
  );
}

/* ── New-event dialog ─────────────────────────────────────────────── */

/**
 * Toolbar "New event" button wrapping the shared EventUpsertDialog in
 * create mode. Default date: today when it's inside the school year,
 * else the first day of the month being viewed.
 */
function NewEventDialog({
  days,
  dayByDate,
  monthKey,
  todayIso,
  onCreated,
}: {
  days: XanoSchoolCalendarDay[];
  dayByDate: Map<string, XanoSchoolCalendarDay>;
  monthKey: string | null;
  todayIso: string;
  onCreated: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [defaultDate, setDefaultDate] = useState("");

  function openDialog() {
    let d = "";
    if (dayByDate.has(todayIso)) d = todayIso;
    else if (monthKey) {
      d = days.find((x) => monthKeyOf(x.date) === monthKey)?.date ?? "";
    }
    setDefaultDate(d || (days[0]?.date ?? ""));
    setOpen(true);
  }

  return (
    <>
      <Button size="sm" onClick={openDialog} disabled={days.length === 0}>
        <Plus className="size-4 mr-1" />
        New event
      </Button>
      {open ? (
        <EventUpsertDialog
          days={days}
          existing={null}
          defaultDate={defaultDate}
          onDone={(saved) => {
            setOpen(false);
            if (saved) onCreated();
          }}
        />
      ) : null}
    </>
  );
}

/* ── Day editor sheet ─────────────────────────────────────────────── */

function DaySheet({
  day,
  days,
  events,
  termLabel,
  seasonName,
  onClose,
  onChanged,
  onRemind,
}: {
  day: XanoSchoolCalendarDay;
  /** The whole year's days — the event modal clamps its date picker
   *  to this range. */
  days: XanoSchoolCalendarDay[];
  events: XanoSchoolCalendarEvent[];
  termLabel: string;
  seasonName: string;
  onClose: () => void;
  onChanged: () => void;
  /** Opens the SMS reminder dialog for one of this day's events. */
  onRemind: (event: XanoSchoolCalendarEvent) => void;
}) {
  const [type, setType] = useState(day.type);
  // Trimmed — a cleared rotation stores the " " sentinel (Xano edits
  // drop empty strings), which the Select must read as "None".
  const [workType, setWorkType] = useState((day.work_type ?? "").trim());
  const [holiday, setHoliday] = useState(day.holiday === true);
  const [isBreak, setIsBreak] = useState(day.break === true);
  const [firstTerm, setFirstTerm] = useState(day.first_day_term === true);
  const [lastTerm, setLastTerm] = useState(day.last_day_term === true);
  const [firstExtern, setFirstExtern] = useState(
    day.first_day_extern_term === true
  );
  const [lastExtern, setLastExtern] = useState(
    day.last_day_extern_term === true
  );
  const [firstIntern, setFirstIntern] = useState(
    day.first_day_intern_term === true
  );
  const [lastIntern, setLastIntern] = useState(
    day.last_day_intern_term === true
  );
  const [savingDay, setSavingDay] = useState(false);

  const dirty =
    type !== day.type ||
    workType !== (day.work_type ?? "").trim() ||
    holiday !== (day.holiday === true) ||
    isBreak !== (day.break === true) ||
    firstTerm !== (day.first_day_term === true) ||
    lastTerm !== (day.last_day_term === true) ||
    firstExtern !== (day.first_day_extern_term === true) ||
    lastExtern !== (day.last_day_extern_term === true) ||
    firstIntern !== (day.first_day_intern_term === true) ||
    lastIntern !== (day.last_day_intern_term === true);

  async function saveDay() {
    if (!dirty || savingDay) return;
    setSavingDay(true);
    try {
      const res = await fetch(`/api/admin/school-calendar/${day.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type,
          work_type: workType,
          holiday,
          break: isBreak,
          first_day_term: firstTerm,
          last_day_term: lastTerm,
          first_day_extern_term: firstExtern,
          last_day_extern_term: lastExtern,
          first_day_intern_term: firstIntern,
          last_day_intern_term: lastIntern,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        throw new Error(err?.error ?? `Save failed (${res.status})`);
      }
      onChanged();
      toast.success("Day updated.");
    } catch (err) {
      console.error("Failed to save calendar day:", err);
      toast.error(err instanceof Error ? err.message : "Couldn't save day.");
    } finally {
      setSavingDay(false);
    }
  }

  const dateLabel = parseDate(day.date).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });

  // null = not editing; 0 = new event; otherwise the event id.
  // Starts closed even on an empty day: the editor is a modal now, so
  // auto-opening it would bury the day settings behind a dialog the
  // moment you click a date.
  const [editingId, setEditingId] = useState<number | null>(null);
  const editingEvent =
    editingId && editingId > 0
      ? (events.find((e) => e.id === editingId) ?? null)
      : null;
  const [deleteTarget, setDeleteTarget] =
    useState<XanoSchoolCalendarEvent | null>(null);
  const [deleting, setDeleting] = useState(false);

  async function deleteEvent() {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      const res = await fetch(
        `/api/admin/school-calendar/events/${deleteTarget.id}`,
        { method: "DELETE" }
      );
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(data?.error ?? `Delete failed (${res.status})`);
      }
      onChanged();
      if (data?.warning) toast.warning(data.warning);
      else toast.success("Event deleted.");
      setDeleteTarget(null);
    } catch (err) {
      console.error("Failed to delete event:", err);
      toast.error(
        err instanceof Error ? err.message : "Couldn't delete event."
      );
    } finally {
      setDeleting(false);
    }
  }

  return (
    <>
      <Sheet open onOpenChange={(o) => !o && onClose()}>
        <SheetContent
          side="right"
          className="flex w-full flex-col gap-0 overflow-y-auto overscroll-contain p-0 sm:max-w-lg"
        >
          <SheetHeader className="border-b px-4 py-3">
            <SheetTitle className="text-base">{dateLabel}</SheetTitle>
            <SheetDescription className="text-xs">
              {termLabel || "—"}
              {seasonName ? ` · ${seasonName}` : ""} · {day.day_of_week}
            </SheetDescription>
          </SheetHeader>

          <div className="space-y-5 px-4 py-4">
            {/* ── Day settings ── */}
            <section className="space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Day settings
              </h3>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-xs">Type</Label>
                  <Select value={type} onValueChange={setType}>
                    <SelectTrigger className="w-full bg-white">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {DAY_TYPES.map((t) => (
                        <SelectItem key={t} value={t}>
                          {t}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">Work type</Label>
                  <Select
                    value={workType || "none"}
                    onValueChange={(v) => setWorkType(v === "none" ? "" : v)}
                  >
                    <SelectTrigger className="w-full bg-white">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {WORK_TYPES.map((w) => (
                        <SelectItem key={w.value || "none"} value={w.value || "none"}>
                          {w.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-x-4 gap-y-2">
                <FlagSwitch id="holiday" label="Holiday" checked={holiday} onChange={setHoliday} />
                <FlagSwitch id="break" label="Break day" checked={isBreak} onChange={setIsBreak} />
                <FlagSwitch id="ft" label="First day of term" checked={firstTerm} onChange={setFirstTerm} />
                <FlagSwitch id="lt" label="Last day of term" checked={lastTerm} onChange={setLastTerm} />
                <FlagSwitch id="fe" label="Externship starts" checked={firstExtern} onChange={setFirstExtern} />
                <FlagSwitch id="le" label="Externship ends" checked={lastExtern} onChange={setLastExtern} />
                <FlagSwitch id="fi" label="Internship starts" checked={firstIntern} onChange={setFirstIntern} />
                <FlagSwitch id="li" label="Internship ends" checked={lastIntern} onChange={setLastIntern} />
              </div>
              <div className="flex justify-end">
                <Button
                  size="sm"
                  onClick={() => void saveDay()}
                  disabled={!dirty || savingDay}
                >
                  {savingDay ? (
                    <>
                      <Loader2 className="size-3.5 mr-1.5 animate-spin" />
                      Saving
                    </>
                  ) : (
                    "Save day"
                  )}
                </Button>
              </div>
            </section>

            {/* ── Events ── */}
            <section className="space-y-3 border-t pt-4">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Events ({events.length})
                </h3>
                <Button
                  variant="outline"
                  size="sm"
                  className="bg-white"
                  onClick={() => setEditingId(0)}
                >
                  <Plus className="size-3.5 mr-1" />
                  Add event
                </Button>
              </div>

              {events.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No events on this day yet.
                </p>
              ) : null}

              <ul className="space-y-3">
                {events.map((e) => {
                  const c = eventColor(e.color);
                  return (
                    <li
                      key={e.id}
                      className="animate-in fade-in-0 slide-in-from-top-1 rounded-lg border bg-white p-4 duration-200"
                    >
                      {/* Header: dot · title · type chip */}
                      <div className="flex items-center gap-2">
                        <span
                          className={cn(
                            "size-2.5 shrink-0 rounded-full",
                            c ? c.dot : "bg-slate-300"
                          )}
                          aria-hidden
                        />
                        <p className="min-w-0 flex-1 truncate text-sm font-semibold">
                          {e.title}
                        </p>
                        {c ? (
                          <span
                            className={cn(
                              "shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium",
                              c.chip
                            )}
                          >
                            {c.label}
                          </span>
                        ) : null}
                      </div>

                      {/* Details */}
                      <div className="mt-2.5 space-y-1.5">
                        <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
                          <Clock className="size-3.5 shrink-0" />
                          {e.start_time
                            ? `${formatSchoolTime(e.start_time)}${
                                e.end_time
                                  ? ` – ${formatSchoolTime(e.end_time)}`
                                  : ""
                              }`
                            : "All day"}
                        </p>
                        {e.location ? (
                          <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
                            <MapPin className="size-3.5 shrink-0" />
                            <span className="truncate">{e.location}</span>
                          </p>
                        ) : null}
                        {e.description ? (
                          <p className="whitespace-pre-wrap text-sm text-muted-foreground">
                            {e.description}
                          </p>
                        ) : null}
                        {e.mandatory || e.parent_volunteer_hours ? (
                          <p className="flex flex-wrap items-center gap-1.5 pt-0.5">
                            {e.mandatory ? (
                              <span className="rounded-full border border-red-200 bg-red-50 px-1.5 py-px text-[10px] font-medium uppercase tracking-wide text-red-700">
                                Mandatory
                              </span>
                            ) : null}
                            {e.parent_volunteer_hours ? (
                              <span className="rounded-full border border-emerald-200 bg-emerald-50 px-1.5 py-px text-[10px] font-medium uppercase tracking-wide text-emerald-700">
                                {e.volunteer_hour_total || 0} vol hrs
                              </span>
                            ) : null}
                          </p>
                        ) : null}
                      </div>

                      {/* Actions — pinned to the card's bottom edge.
                          Send SMS holds the left edge, away from Edit
                          and Delete: it's the one button here that
                          reaches families rather than editing a row. */}
                      <div className="mt-3 flex items-center justify-between gap-2 border-t pt-3">
                        <Button
                          variant="outline"
                          size="sm"
                          className="bg-white shrink-0"
                          onClick={() => onRemind(e)}
                        >
                          <Bell className="size-3.5 mr-1" />
                          Send SMS
                        </Button>
                        <div className="flex items-center gap-2">
                          <Button
                            variant="outline"
                            size="sm"
                            className="bg-white"
                            onClick={() => setEditingId(e.id)}
                          >
                            <Pencil className="size-3.5 mr-1" />
                            Edit
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            className="bg-white text-red-600 hover:bg-red-50 hover:text-red-700"
                            onClick={() => setDeleteTarget(e)}
                          >
                            <Trash2 className="size-3.5 mr-1" />
                            Delete
                          </Button>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>

            </section>
          </div>
        </SheetContent>
      </Sheet>

      {/* Add/Edit open the shared modal over the sheet — the same
          editor the Events sheet and the Volunteer Hours page use, so
          every surface offers the full field set (parent sign-up
          spots, needs, all-day) instead of the trimmed inline form
          that used to render inside the sheet. Sibling of the Sheet,
          not a child, matching EventsSheet. */}
      {editingId !== null ? (
        <EventUpsertDialog
          key={editingId}
          days={days}
          existing={
            editingEvent ? { event: editingEvent, date: day.date } : null
          }
          defaultDate={day.date}
          onDone={(saved) => {
            setEditingId(null);
            if (saved) onChanged();
          }}
        />
      ) : null}

      {/* Delete confirm */}
      <AlertDialog
        open={deleteTarget !== null}
        onOpenChange={(o) => !deleting && !o && setDeleteTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Delete &ldquo;{deleteTarget?.title}&rdquo;?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Removes the event from {dateLabel}. This can&rsquo;t be
              undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Keep event</AlertDialogCancel>
            <AlertDialogAction
              disabled={deleting}
              className="bg-red-600 hover:bg-red-700"
              onClick={(e) => {
                e.preventDefault();
                void deleteEvent();
              }}
            >
              {deleting ? "Deleting…" : "Delete event"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function FlagSwitch({
  id,
  label,
  checked,
  onChange,
}: {
  id: string;
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-2">
      <Label htmlFor={id} className="text-xs font-normal">
        {label}
      </Label>
      <Switch id={id} size="sm" checked={checked} onCheckedChange={onChange} />
    </div>
  );
}

/* ── Terms & seasons management ───────────────────────────────────── */

/** What a sync actually did, for the toast.
 *
 *  Worth spelling out rather than a bare "Synced": the interesting
 *  runs are the ones that found something — days still stamped with a
 *  deleted season, names out of order, a season the school apps were
 *  still showing dates for. */
function plural(n: number, one: string): string {
  return `${n} ${one}${n === 1 ? "" : "s"}`;
}

function describeSeasonSync(result: SeasonSyncResponse): string {
  const found = result.published?.seasons_found ?? 0;
  const head = result.published
    ? `${plural(found, "season")} sent to the school apps`
    : "Seasons sent to the school apps";
  const also: string[] = [];
  if (result.released) {
    also.push(
      `released ${plural(result.released, "day")} from a deleted season`
    );
  }
  if (result.renames.length) {
    also.push(`renumbered ${plural(result.renames.length, "season")}`);
  }
  if (result.published?.seasons_cleared) {
    also.push(
      `cleared dates on ${plural(result.published.seasons_cleared, "season")} over there`
    );
  }
  return also.length ? `${head} — ${also.join(", ")}.` : `${head}.`;
}

/** "Aug 24, 2026" — school years span two calendar years, so the
 *  tables always show the year. */
function fmtMedDate(iso: string): string {
  return parseDate(iso).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

/** "Aug 24 – Oct 9, 2026"; both years shown when the range spans two. */
function fmtTermRange(start: string, end: string): string {
  return start.slice(0, 4) === end.slice(0, 4)
    ? `${fmtShortDate(start)} – ${fmtMedDate(end)}`
    : `${fmtMedDate(start)} – ${fmtMedDate(end)}`;
}

/**
 * Large overlay for managing the year's academic terms and seasons as
 * tables. Add/Edit open their own small modal (TermEditDialog /
 * SeasonEditDialog) on top; deletes confirm via AlertDialog. Counts
 * shown are in-session SCHOOL days, not raw calendar days. A season's
 * dates aren't stored on the season row — they derive from the
 * `school_calendar` day rows assigned to it (`seasons_id`), which the
 * season editor manages via a date range.
 */
function TermsSeasonsDialog({
  yearId,
  terms,
  seasons,
  days,
  onClose,
  onChanged,
}: {
  yearId: number;
  terms: XanoAcademicTerm[];
  seasons: XanoAcademicSeason[];
  days: XanoSchoolCalendarDay[];
  onClose: () => void;
  /** Awaited, so a save's spinner lasts until the new data is on
   *  screen — renumbering renames rows in this very table. */
  onChanged: () => void | Promise<unknown>;
}) {
  // null = closed; { existing: null } = add-new.
  const [termEdit, setTermEdit] = useState<{
    existing: XanoAcademicTerm | null;
  } | null>(null);
  const [seasonEdit, setSeasonEdit] = useState<{
    existing: XanoAcademicSeason | null;
  } | null>(null);

  const [deleteTermTarget, setDeleteTermTarget] =
    useState<XanoAcademicTerm | null>(null);
  const [deleteSeasonTarget, setDeleteSeasonTarget] =
    useState<XanoAcademicSeason | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [syncing, setSyncing] = useState(false);

  /** In-session school days per term (terms_id on day rows). */
  const termSchoolDays = useMemo(() => {
    const m = new Map<number, number>();
    for (const d of days) {
      if (d.type !== "School" || !d.terms_id) continue;
      m.set(d.terms_id, (m.get(d.terms_id) ?? 0) + 1);
    }
    return m;
  }, [days]);

  /** All day rows referencing each term — delete-warning integrity
   *  count (broader than the school-day stat). */
  const termDayRefs = useMemo(() => {
    const m = new Map<number, number>();
    for (const d of days) {
      if (!d.terms_id) continue;
      m.set(d.terms_id, (m.get(d.terms_id) ?? 0) + 1);
    }
    return m;
  }, [days]);

  /** Derived per-season info from assigned day rows: date range,
   *  total assigned days, school-day count, and whether either end of
   *  the range is a changeover date shared with the neighbouring
   *  season (`sharedStart` = this season comes in mid-day). A shared
   *  date counts as a day for BOTH seasons — each really does hold
   *  part of it. */
  const seasonInfo = useMemo(() => {
    const m = new Map<number, SeasonInfo>();
    for (const d of days) {
      const am = seasonAmOf(d);
      const pm = seasonPmOf(d);
      const handoff = seasonHandoffOf(d);
      for (const sid of pm ? [am, pm] : [am]) {
        if (!sid) continue;
        const cur = m.get(sid) ?? {
          start: d.date,
          end: d.date,
          total: 0,
          school: 0,
          sharedStart: false,
          sharedEnd: false,
          startHandoff: 0,
          endHandoff: 0,
        };
        if (d.date <= cur.start) {
          cur.start = d.date;
          cur.sharedStart = sid === pm && am > 0;
          cur.startHandoff = cur.sharedStart ? handoff : 0;
        }
        if (d.date >= cur.end) {
          cur.end = d.date;
          cur.sharedEnd = sid === am && pm > 0;
          cur.endHandoff = cur.sharedEnd ? handoff : 0;
        }
        cur.total += 1;
        if (d.type === "School") cur.school += 1;
        m.set(sid, cur);
      }
    }
    return m;
  }, [days]);

  /** Seasons grouped under their linked term, terms in calendar order
   *  and seasons by first date (undated last). Terms with no seasons
   *  are left out; seasons with no (or a deleted) term close the list
   *  as "Unassigned". */
  const seasonGroups = useMemo(() => {
    const byStart = (a: XanoAcademicSeason, b: XanoAcademicSeason) => {
      const sa = seasonInfo.get(a.id)?.start ?? "9999";
      const sb = seasonInfo.get(b.id)?.start ?? "9999";
      return sa.localeCompare(sb) || a.id - b.id;
    };
    const termIds = new Set(terms.map((t) => t.id));
    const groups = [...terms]
      .sort((a, b) =>
        (a.start_date || "9999").localeCompare(b.start_date || "9999")
      )
      .map((t) => ({
        key: `term:${t.id}`,
        label: t.term_name,
        start: t.start_date,
        end: t.end_date,
        seasons: seasons
          .filter((s) => s.registration_academic_terms_id === t.id)
          .sort(byStart),
      }))
      .filter((g) => g.seasons.length > 0);
    const unassigned = seasons
      .filter((s) => !termIds.has(s.registration_academic_terms_id))
      .sort(byStart);
    if (unassigned.length) {
      groups.push({
        key: "unassigned",
        label: "Unassigned",
        start: "",
        end: "",
        seasons: unassigned,
      });
    }
    return groups;
  }, [terms, seasons, seasonInfo]);

  /** Whatever is wrong with the year's season chain right now — a
   *  season split in two, a stretch belonging to nobody inside a term,
   *  a boundary with no shared changeover date. Empty (and silent)
   *  when the chain is continuous. */
  const chainIssues = useMemo(() => {
    const nameById = new Map(seasons.map((s) => [s.id, s.name]));
    const termById = new Map(
      seasons.map((s) => [s.id, s.registration_academic_terms_id])
    );
    return checkSeasonChain(
      days,
      (id) => nameById.get(id) ?? `Season #${id}`,
      (id) => termById.get(id) ?? 0
    );
  }, [days, seasons]);

  /**
   * Put the year's seasons back in order and publish them.
   *
   * Runs after every season change, not only on the button: the
   * assembly app keeps its own season table and shows whatever the
   * last publish left there, so an edit that isn't pushed is an edit
   * the school doesn't see until the six-hourly task catches up.
   * Refreshing afterwards is part of it — a renumber renames rows in
   * the table the caller is looking at.
   */
  async function syncSeasons({
    wait = false,
  }: { wait?: boolean } = {}): Promise<SeasonSyncResponse | null> {
    try {
      const res = await fetch("/api/admin/academic-seasons/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ yearId, wait }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        throw new Error(err?.error ?? `Sync failed (${res.status})`);
      }
      return (await res.json()) as SeasonSyncResponse;
    } catch (err) {
      console.error("Failed to sync seasons:", err);
      toast.error(
        err instanceof Error
          ? err.message
          : "Couldn't send the seasons to the school apps."
      );
      return null;
    } finally {
      await onChanged();
    }
  }

  async function runSync() {
    if (syncing) return;
    setSyncing(true);
    try {
      const result = await syncSeasons({ wait: true });
      if (result) toast.success(describeSeasonSync(result));
    } finally {
      setSyncing(false);
    }
  }

  async function runDelete(
    url: string,
    label: string,
    after: () => void,
    { resync = false }: { resync?: boolean } = {}
  ) {
    if (deleting) return;
    setDeleting(true);
    try {
      const res = await fetch(url, { method: "DELETE" });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        throw new Error(err?.error ?? `Delete failed (${res.status})`);
      }
      if (resync) await syncSeasons();
      else await onChanged();
      toast.success(`${label} deleted.`);
      after();
    } catch (err) {
      console.error(`Failed to delete ${label.toLowerCase()}:`, err);
      toast.error(
        err instanceof Error
          ? err.message
          : `Couldn't delete ${label.toLowerCase()}.`
      );
    } finally {
      setDeleting(false);
    }
  }

  return (
    <>
      <Dialog open onOpenChange={(o) => !o && onClose()}>
        <DialogContent className="flex max-h-[85vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-4xl">
          <DialogHeader className="border-b px-6 py-4 pr-12">
            <DialogTitle>Terms &amp; seasons</DialogTitle>
            <DialogDescription>
              Academic terms and seasons for this school year — dates,
              in-session school-day counts, and the links between them.
            </DialogDescription>
          </DialogHeader>

          <div className="min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain px-6 py-5">
            {/* ── Terms table ── */}
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Terms ({terms.length})
                </h3>
                <Button
                  variant="outline"
                  size="sm"
                  className="bg-white"
                  onClick={() => setTermEdit({ existing: null })}
                >
                  <Plus className="size-3.5 mr-1" />
                  Add term
                </Button>
              </div>
              <div className="overflow-hidden rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Term</TableHead>
                      <TableHead>Starts</TableHead>
                      <TableHead>Ends</TableHead>
                      <TableHead className="text-right">
                        School days
                      </TableHead>
                      <TableHead className="w-20">
                        <span className="sr-only">Actions</span>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {terms.length === 0 ? (
                      <TableRow>
                        <TableCell
                          colSpan={5}
                          className="py-6 text-center text-sm text-muted-foreground"
                        >
                          No terms for this school year yet.
                        </TableCell>
                      </TableRow>
                    ) : (
                      terms.map((t) => (
                        <TableRow key={t.id}>
                          <TableCell className="font-medium">
                            {t.term_name}
                            {t.isActive ? (
                              <span className="ml-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-1.5 py-px text-[10px] font-medium uppercase tracking-wide text-emerald-700 align-middle">
                                Active
                              </span>
                            ) : null}
                          </TableCell>
                          <TableCell className="tabular-nums">
                            {t.start_date ? fmtMedDate(t.start_date) : "—"}
                          </TableCell>
                          <TableCell className="tabular-nums">
                            {t.end_date ? fmtMedDate(t.end_date) : "—"}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {termSchoolDays.get(t.id) ?? 0}
                          </TableCell>
                          <TableCell>
                            <div className="flex justify-end gap-1">
                              <Button
                                variant="ghost"
                                size="sm"
                                className="size-7 p-0"
                                onClick={() =>
                                  setTermEdit({ existing: t })
                                }
                                aria-label={`Edit ${t.term_name}`}
                              >
                                <Pencil className="size-3.5" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                className="size-7 p-0 text-red-600 hover:text-red-700"
                                onClick={() => setDeleteTermTarget(t)}
                                aria-label={`Delete ${t.term_name}`}
                              >
                                <Trash2 className="size-3.5" />
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
            </section>

            {/* ── Seasons table ── */}
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Seasons ({seasons.length})
                </h3>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    className="bg-white"
                    disabled={syncing}
                    onClick={() => void runSync()}
                  >
                    {syncing ? (
                      <Loader2 className="size-3.5 mr-1 animate-spin" />
                    ) : (
                      <RefreshCw className="size-3.5 mr-1" />
                    )}
                    {syncing ? "Syncing…" : "Sync to school apps"}
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="bg-white"
                    onClick={() => setSeasonEdit({ existing: null })}
                  >
                    <Plus className="size-3.5 mr-1" />
                    Add season
                  </Button>
                </div>
              </div>
              <div className="overflow-hidden rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Season</TableHead>
                      <TableHead>Dates</TableHead>
                      <TableHead className="text-right">
                        School days
                      </TableHead>
                      <TableHead className="w-20">
                        <span className="sr-only">Actions</span>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {seasons.length === 0 ? (
                      <TableRow>
                        <TableCell
                          colSpan={4}
                          className="py-6 text-center text-sm text-muted-foreground"
                        >
                          No seasons for this school year yet.
                        </TableCell>
                      </TableRow>
                    ) : (
                      seasonGroups.map((g) => (
                        <Fragment key={g.key}>
                          <TableRow className="bg-muted/40 hover:bg-muted/40">
                            <TableCell colSpan={2} className="py-2">
                              <span className="font-semibold">{g.label}</span>
                              <span className="ml-2 text-xs text-muted-foreground tabular-nums">
                                {g.start && g.end
                                  ? `${fmtTermRange(g.start, g.end)} · `
                                  : ""}
                                {g.seasons.length}{" "}
                                {g.seasons.length === 1 ? "season" : "seasons"}
                              </span>
                            </TableCell>
                            <TableCell className="py-2 text-right font-semibold tabular-nums">
                              {g.seasons.reduce(
                                (n, s) =>
                                  n + (seasonInfo.get(s.id)?.school ?? 0),
                                0
                              )}
                            </TableCell>
                            <TableCell className="py-2" />
                          </TableRow>
                        {g.seasons.map((s) => {
                          const info = seasonInfo.get(s.id);
                          return (
                            <TableRow key={s.id}>
                              <TableCell className="pl-6 font-medium">
                                {s.name}
                              </TableCell>
                              <TableCell className="tabular-nums">
                                {info
                                  ? `${fmtMedDate(info.start)} – ${fmtMedDate(info.end)}`
                                  : "No dates set"}
                                {info && (info.sharedStart || info.sharedEnd) ? (
                                  <div className="text-[11px] text-muted-foreground">
                                    {[
                                      info.sharedStart
                                        ? `${fmtShortDate(info.start)} from ${fmtMinutes(info.startHandoff) || "mid-day"}`
                                        : "",
                                      info.sharedEnd
                                        ? `${fmtShortDate(info.end)} until ${fmtMinutes(info.endHandoff) || "mid-day"}`
                                        : "",
                                    ]
                                      .filter(Boolean)
                                      .join(" · ")}
                                  </div>
                                ) : null}
                              </TableCell>
                              <TableCell className="text-right tabular-nums">
                                {info?.school ?? 0}
                              </TableCell>
                              <TableCell>
                                <div className="flex justify-end gap-1">
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    className="size-7 p-0"
                                    onClick={() =>
                                      setSeasonEdit({ existing: s })
                                    }
                                    aria-label={`Edit ${s.name}`}
                                  >
                                    <Pencil className="size-3.5" />
                                  </Button>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    className="size-7 p-0 text-red-600 hover:text-red-700"
                                    onClick={() =>
                                      setDeleteSeasonTarget(s)
                                    }
                                    aria-label={`Delete ${s.name}`}
                                  >
                                    <Trash2 className="size-3.5" />
                                  </Button>
                                </div>
                              </TableCell>
                            </TableRow>
                          );
                        })}
                        </Fragment>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
              {chainIssues.length ? (
                <div className="space-y-1.5">
                  {chainIssues.map((issue) => (
                    <p
                      key={issue.key}
                      className={cn(
                        "rounded-md border px-3 py-2 text-[11px] leading-relaxed",
                        issue.level === "error"
                          ? "border-red-200 bg-red-50 text-red-700"
                          : "border-amber-200 bg-amber-50/60 text-amber-800"
                      )}
                    >
                      {issue.message}
                    </p>
                  ))}
                </div>
              ) : null}
              <p className="text-[11px] text-muted-foreground">
                Season dates come from the calendar days assigned to the
                season — pick the range in the season editor. Two
                seasons can share a changeover date, one holding the
                morning and the other the rest of the day. Seasons are
                numbered in calendar order and sent to the school apps
                (assembly, crew points) on every save; Sync re-sends
                them now.
              </p>
            </section>
          </div>
        </DialogContent>
      </Dialog>

      {/* Add/Edit modals — stacked over the tables */}
      {termEdit ? (
        <TermEditDialog
          key={termEdit.existing?.id ?? 0}
          yearId={yearId}
          terms={terms}
          days={days}
          existing={termEdit.existing}
          onDone={(saved) => {
            setTermEdit(null);
            if (saved) void onChanged();
          }}
        />
      ) : null}
      {seasonEdit ? (
        <SeasonEditDialog
          key={seasonEdit.existing?.id ?? 0}
          yearId={yearId}
          terms={terms}
          seasons={seasons}
          days={days}
          existing={seasonEdit.existing}
          onDone={async (saved) => {
            // Sync before closing, so the editor's spinner covers the
            // renumber and the table behind it is already up to date.
            if (saved) await syncSeasons();
            setSeasonEdit(null);
          }}
        />
      ) : null}

      {/* Term delete confirm */}
      <AlertDialog
        open={deleteTermTarget !== null}
        onOpenChange={(o) => !deleting && !o && setDeleteTermTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Delete &ldquo;{deleteTermTarget?.term_name}&rdquo;?
            </AlertDialogTitle>
            <AlertDialogDescription>
              {(() => {
                const refs = deleteTermTarget
                  ? (termDayRefs.get(deleteTermTarget.id) ?? 0)
                  : 0;
                const school = deleteTermTarget
                  ? (termSchoolDays.get(deleteTermTarget.id) ?? 0)
                  : 0;
                return refs > 0
                  ? `This term still covers ${school} school days (${refs} days on the calendar reference it) — those days will keep pointing at a term that no longer exists. This can't be undone.`
                  : "This can't be undone.";
              })()}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>
              Keep term
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={deleting}
              className="bg-red-600 hover:bg-red-700"
              onClick={(e) => {
                e.preventDefault();
                if (!deleteTermTarget) return;
                void runDelete(
                  `/api/admin/academic-terms/${deleteTermTarget.id}`,
                  "Term",
                  () => setDeleteTermTarget(null)
                );
              }}
            >
              {deleting ? "Deleting…" : "Delete term"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Season delete confirm */}
      <AlertDialog
        open={deleteSeasonTarget !== null}
        onOpenChange={(o) =>
          !deleting && !o && setDeleteSeasonTarget(null)
        }
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Delete &ldquo;{deleteSeasonTarget?.name}&rdquo;?
            </AlertDialogTitle>
            <AlertDialogDescription>
              {(() => {
                const n = deleteSeasonTarget
                  ? (seasonInfo.get(deleteSeasonTarget.id)?.total ?? 0)
                  : 0;
                return n > 0
                  ? `Clears the season from the ${n} days assigned to it, then deletes it. This can't be undone.`
                  : "This can't be undone.";
              })()}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>
              Keep season
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={deleting}
              className="bg-red-600 hover:bg-red-700"
              onClick={(e) => {
                e.preventDefault();
                if (!deleteSeasonTarget) return;
                void runDelete(
                  `/api/admin/academic-seasons/${deleteSeasonTarget.id}`,
                  "Season",
                  () => setDeleteSeasonTarget(null),
                  // Deleting the middle season renumbers the rest and
                  // changes what the school apps publish.
                  { resync: true }
                );
              }}
            >
              {deleting ? "Deleting…" : "Delete season"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/**
 * Small modal for adding/editing one academic term. A new term is
 * pre-filled as the next "Term N", starting on the first school day
 * after the latest term ends; days inside the year's other terms are
 * blocked in the picker so two terms can't overlap.
 */
function TermEditDialog({
  yearId,
  terms,
  days,
  existing,
  onDone,
}: {
  yearId: number;
  /** The year's terms — the next number, and the dates to keep clear. */
  terms: XanoAcademicTerm[];
  days: XanoSchoolCalendarDay[];
  /** Null = creating a new term. */
  existing: XanoAcademicTerm | null;
  onDone: (saved: boolean) => void;
}) {
  const others = useMemo(
    () =>
      terms.filter(
        (t) => t.id !== existing?.id && t.start_date && t.end_date
      ),
    [terms, existing?.id]
  );
  const [initial] = useState(() => {
    if (existing) {
      return {
        name: existing.term_name ?? "",
        start: existing.start_date ?? "",
      };
    }
    const numbers = terms
      .map((t) => /^term\s+(\d+)$/i.exec(t.term_name?.trim() ?? "")?.[1])
      .filter(Boolean)
      .map(Number);
    const next = (numbers.length ? Math.max(...numbers) : terms.length) + 1;
    const lastEnd = others.reduce(
      (m, t) => ((t.end_date ?? "") > m ? (t.end_date ?? "") : m),
      ""
    );
    const firstSchool = days.find(
      (d) => (!lastEnd || d.date > lastEnd) && canBeChangeover(d)
    );
    // No school day left after the last term → nothing to suggest.
    return { name: `Term ${next}`, start: firstSchool?.date ?? "" };
  });
  const [name, setName] = useState(initial.name);
  const [startDate, setStartDate] = useState(initial.start);
  const [endDate, setEndDate] = useState(existing?.end_date ?? "");
  const [active, setActive] = useState(existing?.isActive === true);
  const [saving, setSaving] = useState(false);

  const rangeInvalid = Boolean(startDate && endDate && endDate < startDate);
  const dayByDate = useMemo(
    () => new Map(days.map((d) => [d.date, d])),
    [days]
  );
  const termOn = (iso: string) =>
    others.find(
      (t) => (t.start_date as string) <= iso && iso <= (t.end_date as string)
    );
  let min = days[0]?.date || "";
  let max = days[days.length - 1]?.date || "";
  if (existing?.start_date && (!min || existing.start_date < min))
    min = existing.start_date;
  if (existing?.end_date && (!max || existing.end_date > max))
    max = existing.end_date;
  const overlapping = (s: string, e: string) =>
    others.find(
      (t) => (t.start_date as string) <= e && (t.end_date as string) >= s
    );
  const clash =
    startDate && endDate && !rangeInvalid
      ? overlapping(startDate, endDate)
      : undefined;
  const schoolDays =
    startDate && endDate && !rangeInvalid
      ? days.filter(
          (d) =>
            d.date >= startDate && d.date <= endDate && d.type === "School"
        ).length
      : 0;

  async function save() {
    const trimmed = name.trim();
    if (!trimmed || saving || rangeInvalid || clash) return;
    setSaving(true);
    try {
      const res = await fetch(
        existing
          ? `/api/admin/academic-terms/${existing.id}`
          : "/api/admin/academic-terms",
        {
          method: existing ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            term_name: trimmed,
            start_date: startDate || null,
            end_date: endDate || null,
            isActive: active,
            ...(existing
              ? {}
              : { registration_school_years_id: yearId }),
          }),
        }
      );
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        throw new Error(err?.error ?? `Save failed (${res.status})`);
      }
      toast.success(existing ? "Term updated." : "Term added.");
      onDone(true);
    } catch (err) {
      console.error("Failed to save term:", err);
      toast.error(
        err instanceof Error ? err.message : "Couldn't save term."
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !saving && !o && onDone(false)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {existing ? `Edit ${existing.term_name}` : "New term"}
          </DialogTitle>
          <DialogDescription>
            Term name, date range, and whether it&rsquo;s the active
            term. Dates already inside another term are blocked.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label className="text-xs">Name</Label>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Term 1"
            />
          </div>
          <RangeCalendar
            start={startDate}
            end={endDate}
            onChange={(s, e) => {
              setStartDate(s);
              setEndDate(e);
            }}
            min={min || undefined}
            max={max || undefined}
            dayInfo={(iso) => {
              const other = termOn(iso);
              const d = dayByDate.get(iso);
              return {
                blocked: Boolean(other),
                off: d ? !canBeChangeover(d) : false,
                title: other?.term_name,
              };
            }}
            canStart={(iso) => !termOn(iso)}
            canEnd={(s, iso) => iso >= s && !overlapping(s, iso)}
          />
          <p className="text-[11px] text-muted-foreground">
            {startDate && endDate && !rangeInvalid
              ? `${plural(schoolDays, "school day")} · ${plural(daysBetweenIso(startDate, endDate) + 1, "calendar day")}`
              : startDate
                ? "Now pick the term's last day."
                : "Pick the first day, then the last."}
          </p>
          {clash ? (
            <p className="text-xs text-red-600">
              Overlaps {clash.term_name} (
              {fmtShortDate(clash.start_date as string)} –{" "}
              {fmtShortDate(clash.end_date as string)}).
            </p>
          ) : null}
          {existing && (existing.start_date || existing.end_date) ? (
            <p className="text-[11px] text-muted-foreground">
              Saved dates can be changed here, but not cleared.
            </p>
          ) : null}
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="term-active" className="text-xs font-normal">
              Active term
            </Label>
            <Switch
              id="term-active"
              size="sm"
              checked={active}
              onCheckedChange={setActive}
            />
          </div>
        </div>
        <DialogFooter>
          <Button
            variant="outline"
            size="sm"
            className="bg-white"
            disabled={saving}
            onClick={() => onDone(false)}
          >
            Cancel
          </Button>
          <Button
            size="sm"
            onClick={() => void save()}
            disabled={saving || !name.trim() || rangeInvalid || Boolean(clash)}
          >
            {saving ? (
              <>
                <Loader2 className="size-3.5 mr-1.5 animate-spin" />
                Saving
              </>
            ) : (
              "Save"
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Small modal for adding/editing one season. The date range here
 * drives the calendar-day assignment: saving stamps `seasons_id` on
 * every day row in the range (via the season's /days endpoint) and
 * clears rows that fell out of it, so the season always reflects the
 * selected dates.
 *
 * Nobody types a name: seasons are "Season N" in calendar order within
 * their term (the sync renumbers them after every save), so the dialog
 * just shows the number the picked dates give it. A new season opens
 * on the term the year's latest season sits in (or the next one, once
 * that term is full), starting where that season leaves off and
 * running as long as it did — usually one click from right.
 *
 * Days other seasons hold are blocked in the picker. The one exception
 * is a range's two ends, which may share a neighbour's first or last
 * school day as a mid-day changeover; a changeover time appears for it.
 */
function SeasonEditDialog({
  yearId,
  terms,
  seasons,
  days,
  existing,
  onDone,
}: {
  yearId: number;
  terms: XanoAcademicTerm[];
  /** The year's seasons — names the season on the other side of a
   *  shared changeover date. */
  seasons: XanoAcademicSeason[];
  days: XanoSchoolCalendarDay[];
  /** Null = creating a new season. */
  existing: XanoAcademicSeason | null;
  /** Awaited on a save: the parent renumbers and publishes the
   *  seasons, and the button should still say "Saving…" while it
   *  does. */
  onDone: (saved: boolean) => void | Promise<unknown>;
}) {
  const selfId = existing?.id ?? NEW_SEASON_ID;
  // Days currently assigned to this season, either slot (days arrive
  // date-sorted), seeding the range with its present span.
  const assigned = existing
    ? days.filter(
        (d) =>
          seasonAmOf(d) === existing.id || seasonPmOf(d) === existing.id
      )
    : [];

  const sortedTerms = useMemo(
    () =>
      [...terms].sort((a, b) =>
        (a.start_date || "9999").localeCompare(b.start_date || "9999")
      ),
    [terms]
  );
  const termById = useMemo(
    () => new Map(terms.map((t) => [t.id, t])),
    [terms]
  );
  const suggestFor = (tid: number) => {
    const t = termById.get(tid);
    return suggestSeasonRange({
      days,
      seasonId: selfId,
      termStart: t?.start_date ?? "",
      termEnd: t?.end_date ?? "",
      termSeasonIds: seasons
        .filter((s) => s.registration_academic_terms_id === tid && s.id !== selfId)
        .map((s) => s.id),
    });
  };

  const [initial] = useState(() => {
    if (existing) {
      return {
        termId: String(existing.registration_academic_terms_id || 0),
        start: assigned[0]?.date ?? "",
        end: assigned[assigned.length - 1]?.date ?? "",
      };
    }
    // Carry on from the year's latest season: its term while there's
    // room left in it, else the next term that has some.
    const spans = seasonSpans(days, selfId);
    let latest: { termId: number; end: string } | null = null;
    for (const s of seasons) {
      const sp = spans.get(s.id);
      if (!sp || !termById.has(s.registration_academic_terms_id)) continue;
      if (!latest || sp.end > latest.end) {
        latest = { termId: s.registration_academic_terms_id, end: sp.end };
      }
    }
    const from = latest
      ? Math.max(sortedTerms.findIndex((t) => t.id === latest.termId), 0)
      : 0;
    // A term with only a day or two left over (the last day after its
    // final season) is treated as full — the next season most likely
    // belongs to the following term. Picking the term back still offers
    // the leftover days.
    let leftover: { termId: string; start: string; end: string } | null =
      null;
    for (const t of sortedTerms.slice(from)) {
      const r = suggestFor(t.id);
      if (!r) continue;
      const school = days.filter(
        (d) => d.date >= r.start && d.date <= r.end && canBeChangeover(d)
      ).length;
      if (school >= 3) return { termId: String(t.id), ...r };
      leftover ??= { termId: String(t.id), ...r };
    }
    if (leftover) return leftover;
    return {
      termId: String(latest?.termId ?? sortedTerms[0]?.id ?? 0),
      start: "",
      end: "",
    };
  });
  const [termId, setTermId] = useState(initial.termId);
  const [startDate, setStartDate] = useState(initial.start);
  const [endDate, setEndDate] = useState(initial.end);
  const [saving, setSaving] = useState(false);
  // Remounts the picker on a term switch, so it opens on the new dates.
  const [pickerKey, setPickerKey] = useState(0);

  const term = termById.get(Number(termId));
  const noRoom = useMemo(
    () => !existing && !suggestFor(Number(termId)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [existing, termId, days, seasons]
  );

  function changeTerm(v: string) {
    setTermId(v);
    if (existing) return;
    // A new season follows the chosen term's own latest season.
    const r = suggestFor(Number(v));
    setStartDate(r?.start ?? "");
    setEndDate(r?.end ?? "");
    setPickerKey((k) => k + 1);
  }

  const halfRange = Boolean(startDate) !== Boolean(endDate);
  const rangeInvalid =
    halfRange || Boolean(startDate && endDate && endDate < startDate);

  const schoolDaysInRange =
    startDate && endDate && endDate >= startDate
      ? days.filter(
          (d) =>
            d.date >= startDate &&
            d.date <= endDate &&
            d.type === "School"
        ).length
      : 0;

  const seasonNameById = useMemo(
    () => new Map(seasons.map((s) => [s.id, s.name])),
    [seasons]
  );
  const seasonTermById = useMemo(
    () =>
      new Map(seasons.map((s) => [s.id, s.registration_academic_terms_id])),
    [seasons]
  );

  // The name the picked dates give it — what the renumber will write.
  // A season someone deliberately named keeps its name.
  const autoName = autoSeasonName({
    days,
    seasons,
    seasonId: selfId,
    termId: Number(termId) || 0,
    start: startDate,
  });
  const displayName =
    existing && !isAutoSeasonName(existing.name) ? existing.name : autoName;

  // What each date can be for this season, and how far the picker may
  // roam: the linked term's dates (plus wherever the season already
  // sits, so a legacy range can still be kept).
  const avail = useMemo(
    () => seasonDayAvailability(days, selfId),
    [days, selfId]
  );
  const dayByDate = useMemo(
    () => new Map(days.map((d) => [d.date, d])),
    [days]
  );
  let winStart = term?.start_date || days[0]?.date || "";
  let winEnd = term?.end_date || days[days.length - 1]?.date || "";
  if (assigned.length) {
    if (assigned[0].date < winStart) winStart = assigned[0].date;
    const last = assigned[assigned.length - 1].date;
    if (last > winEnd) winEnd = last;
  }
  const inWindow = (iso: string) =>
    (!winStart || iso >= winStart) && (!winEnd || iso <= winEnd);

  const nameWithTerm = (id: number) => {
    const name = seasonNameById.get(id) ?? `Season #${id}`;
    const t = termById.get(seasonTermById.get(id) ?? 0);
    return t && t.id !== Number(termId) ? `${name} (${t.term_name})` : name;
  };

  function dayInfo(iso: string): RangeCalendarDayInfo {
    const d = dayByDate.get(iso);
    const a = avail.get(iso);
    if (!d || !a) return { blocked: true, title: "Not on this year's calendar" };
    const off = !canBeChangeover(d);
    if (!inWindow(iso)) {
      return {
        blocked: true,
        off,
        title: term ? `Outside ${term.term_name}` : undefined,
      };
    }
    const held = a.heldBy.map(nameWithTerm).join(" → ");
    if (a.free) return { off, title: off ? String(d.type) : undefined };
    if (a.asStart || a.asEnd) {
      return {
        off,
        shared: true,
        title: `${held} — can be shared as a changeover day`,
      };
    }
    return { blocked: true, off, title: held };
  }

  // Which endpoints the picked range shares with a neighbouring
  // season — planned through the same module the /days endpoint uses,
  // so what the dialog promises is what gets written.
  const { start: shareStartWith, end: shareEndWith } = useMemo(
    () =>
      changeoverPartners({
        days,
        seasonId: selfId,
        start: startDate,
        end: endDate,
      }),
    [days, selfId, startDate, endDate]
  );

  // Changeovers all happen at the same hour here, so the pickers open
  // on 10:30 and can't be emptied — a shared day always has a time.
  const seedHandoff = (day: XanoSchoolCalendarDay | undefined) =>
    minutesToTimeInput(
      (day ? seasonHandoffOf(day) : 0) || DEFAULT_HANDOFF_MINUTES
    );
  const [startHandoff, setStartHandoff] = useState(() =>
    seedHandoff(assigned[0])
  );
  const [endHandoff, setEndHandoff] = useState(() =>
    seedHandoff(assigned[assigned.length - 1])
  );

  // Live chain verdict for the picked range — the same call the /days
  // endpoint refuses on, so the dialog can't promise a save the server
  // will reject. A season being created has no id yet, so it previews
  // under NEW_SEASON_ID.
  const preview = useMemo(
    () =>
      rangeInvalid
        ? null
        : previewSeasonSave({
            days,
            seasonId: selfId,
            start: startDate || null,
            end: endDate || null,
            handoffStart: timeInputToMinutes(startHandoff),
            handoffEnd: timeInputToMinutes(endHandoff),
            nameOf: (id) =>
              id === selfId
                ? displayName
                : (seasonNameById.get(id) ?? `Season #${id}`),
            termOf: (id) =>
              id === selfId ? Number(termId) : (seasonTermById.get(id) ?? 0),
          }),
    [
      days,
      selfId,
      startDate,
      endDate,
      startHandoff,
      endHandoff,
      rangeInvalid,
      displayName,
      seasonNameById,
      termId,
      seasonTermById,
    ]
  );
  const blocked = preview?.blocked === true;
  const needsDates = !existing && !(startDate && endDate);

  async function save() {
    if (saving || rangeInvalid || blocked || needsDates) return;
    setSaving(true);
    try {
      const res = await fetch(
        existing
          ? `/api/admin/academic-seasons/${existing.id}`
          : "/api/admin/academic-seasons",
        {
          method: existing ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: displayName,
            registration_academic_terms_id: Number(termId) || 0,
            ...(existing
              ? {}
              : { registration_school_years_id: yearId }),
          }),
        }
      );
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        throw new Error(err?.error ?? `Save failed (${res.status})`);
      }
      const saved = await res.json().catch(() => null);
      const seasonId = existing?.id ?? Number(saved?.id);

      // Day assignment: set when a full range is picked; clear when
      // the range was blanked out and the season had days before.
      const wantAssign = Boolean(startDate && endDate);
      const wantClear =
        !startDate && !endDate && assigned.length > 0;
      if (seasonId && (wantAssign || wantClear)) {
        const dres = await fetch(
          `/api/admin/academic-seasons/${seasonId}/days`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              yearId,
              start_date: wantAssign ? startDate : null,
              end_date: wantAssign ? endDate : null,
              // Only meaningful on a shared endpoint — the endpoint
              // ignores them otherwise.
              handoff_start:
                wantAssign && shareStartWith
                  ? timeInputToMinutes(startHandoff)
                  : 0,
              handoff_end:
                wantAssign && shareEndWith
                  ? timeInputToMinutes(endHandoff)
                  : 0,
            }),
          }
        );
        if (!dres.ok) {
          const err = await dres.json().catch(() => null);
          toast.error(
            err?.error ??
              "Season saved, but assigning its days failed — reopen it and try again."
          );
          await onDone(true);
          return;
        }
      }
      toast.success(
        existing ? `${displayName} updated.` : `${displayName} added.`
      );
      await onDone(true);
    } catch (err) {
      console.error("Failed to save season:", err);
      toast.error(
        err instanceof Error ? err.message : "Couldn't save season."
      );
    } finally {
      setSaving(false);
    }
  }

  const calendarDays =
    startDate && endDate && endDate >= startDate
      ? daysBetweenIso(startDate, endDate) + 1
      : 0;

  return (
    <Dialog open onOpenChange={(o) => !saving && !o && onDone(false)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {existing ? `Edit ${existing.name}` : `New season · ${displayName}`}
          </DialogTitle>
          <DialogDescription>
            {existing && !isAutoSeasonName(existing.name)
              ? "Pick the term and the days this season covers."
              : "Pick the term and the days it covers — seasons are numbered automatically in calendar order within their term."}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label className="text-xs">Term</Label>
            <Select value={termId} onValueChange={changeTerm}>
              <SelectTrigger className="w-full bg-white">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="0">Not linked</SelectItem>
                {sortedTerms.map((t) => (
                  <SelectItem key={t.id} value={String(t.id)}>
                    {t.term_name}
                    {t.start_date && t.end_date
                      ? ` (${fmtShortDate(t.start_date)} – ${fmtShortDate(t.end_date)})`
                      : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <RangeCalendar
            key={pickerKey}
            start={startDate}
            end={endDate}
            onChange={(s, e) => {
              setStartDate(s);
              setEndDate(e);
            }}
            min={winStart || undefined}
            max={winEnd || undefined}
            dayInfo={dayInfo}
            canStart={(iso) => {
              const a = avail.get(iso);
              return inWindow(iso) && Boolean(a && (a.free || a.asStart));
            }}
            canEnd={(s, iso) =>
              inWindow(iso) && canSpanRange(days, avail, s, iso)
            }
            startNote={
              shareStartWith
                ? `from ${fmtMinutes(timeInputToMinutes(startHandoff))}`
                : undefined
            }
            endNote={
              shareEndWith
                ? `until ${fmtMinutes(timeInputToMinutes(endHandoff))}`
                : undefined
            }
          />

          <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
            {startDate && endDate && endDate >= startDate ? (
              <span>
                {plural(schoolDaysInRange, "school day")} ·{" "}
                {plural(calendarDays, "calendar day")}
              </span>
            ) : halfRange ? (
              <span className="text-foreground">
                Now pick the season&rsquo;s last day.
              </span>
            ) : noRoom ? (
              <span className="text-amber-700">
                Every school day in {term?.term_name ?? "this term"} already
                belongs to a season.
              </span>
            ) : (
              <span>Pick the first day, then the last.</span>
            )}
            <span className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1">
                <span className="size-1.5 rounded-full bg-amber-500" />
                changeover
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-3 rounded-sm bg-muted" />
                other season
              </span>
            </span>
          </div>

          {/* Changeover times — one picker per shared endpoint. */}
          {shareStartWith ? (
            <div className="flex items-center justify-between gap-3 rounded-md border border-amber-200 bg-amber-50/60 px-3 py-2">
              <div className="space-y-0.5">
                <p className="text-xs font-medium">
                  Starts mid-day {fmtShortDate(startDate)}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  {seasonNameById.get(shareStartWith) ?? "The season before"}{" "}
                  keeps that morning.
                </p>
              </div>
              <TimeSelect
                value={startHandoff}
                onChange={setStartHandoff}
                ariaLabel="Changeover time on the first day"
                clearable={false}
              />
            </div>
          ) : null}
          {shareEndWith ? (
            <div className="flex items-center justify-between gap-3 rounded-md border border-amber-200 bg-amber-50/60 px-3 py-2">
              <div className="space-y-0.5">
                <p className="text-xs font-medium">
                  Ends mid-day {fmtShortDate(endDate)}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  {seasonNameById.get(shareEndWith) ?? "The next season"}{" "}
                  takes over after.
                </p>
              </div>
              <TimeSelect
                value={endHandoff}
                onChange={setEndHandoff}
                ariaLabel="Changeover time on the last day"
                clearable={false}
              />
            </div>
          ) : null}
          {/* Chain safety nets — errors block the save, warnings don't. */}
          {preview && (preview.errors.length > 0 || preview.warnings.length > 0) ? (
            <div className="space-y-1.5">
              {preview.errors.map((issue) => (
                <p
                  key={issue.key}
                  className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-[11px] leading-relaxed text-red-700"
                >
                  <span className="font-medium">Can&rsquo;t save: </span>
                  {issue.message}
                </p>
              ))}
              {preview.warnings.map((issue) => (
                <p
                  key={issue.key}
                  className="rounded-md border border-amber-200 bg-amber-50/60 px-3 py-2 text-[11px] leading-relaxed text-amber-800"
                >
                  {issue.message}
                </p>
              ))}
            </div>
          ) : null}
        </div>
        <DialogFooter className="sm:justify-between">
          {existing && (startDate || endDate) ? (
            <Button
              variant="ghost"
              size="sm"
              className="text-muted-foreground"
              disabled={saving}
              onClick={() => {
                setStartDate("");
                setEndDate("");
              }}
            >
              Clear dates
            </Button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              className="bg-white"
              disabled={saving}
              onClick={() => onDone(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={() => void save()}
              disabled={saving || rangeInvalid || blocked || needsDates}
            >
              {saving ? (
                <>
                  <Loader2 className="size-3.5 mr-1.5 animate-spin" />
                  Saving
                </>
              ) : existing ? (
                "Save"
              ) : (
                `Add ${displayName}`
              )}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
