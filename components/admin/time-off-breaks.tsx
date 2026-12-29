"use client";

import { Fragment, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Check, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  TimeOffPeopleList,
  TimeOffStat,
} from "@/components/admin/time-off-people";
import {
  breakUsage,
  shortDay,
  type BreakBlock,
  type BreakRun,
  type BreakWeek,
} from "@/lib/time-off";
import { formatDateUs } from "@/lib/us-date";
import { cn } from "@/lib/utils";
import type {
  AdminTimeOffResponse,
  AdminTimeOffUpdateResponse,
} from "@/app/api/admin/time-off/route";

/**
 * Senior Educators' break-week time off: pick a person, then check the
 * days they are taking. Only break days are on the calendar, laid out
 * one Monday–Friday row per break week. Each card is one term's breaks,
 * which share a budget: a week per term, three for summer.
 *
 * A click saves straight away. The day shows a spinner until the
 * server's answer is on screen, and saves run one at a time so two
 * quick clicks can't answer out of order and undo each other.
 */

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri"];

const pendingKey = (teacherId: string, date: string) => `${teacherId}|${date}`;

export function TimeOffBreaksPanel({
  data,
  yearId,
  onSaved,
}: {
  data: AdminTimeOffResponse;
  yearId: number;
  /** Put the saved days into the page's data; resolves once rendered. */
  onSaved: (daysOff: AdminTimeOffUpdateResponse["daysOff"]) => Promise<unknown>;
}) {
  const { seniorEducators, daysOff, blocks, allotment } = data;
  const [pickedId, setPickedId] = useState<string | null>(null);
  const selected =
    seniorEducators.find((p) => p.id === pickedId) ?? seniorEducators[0] ?? null;

  const [pending, setPending] = useState<Set<string>>(new Set());
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const takenBy = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const row of daysOff) {
      const set = map.get(row.teachers_id) ?? new Set<string>();
      set.add(row.date);
      map.set(row.teachers_id, set);
    }
    return map;
  }, [daysOff]);

  /** date → names of everyone off that day. */
  const offOn = useMemo(() => {
    const nameById = new Map(seniorEducators.map((p) => [p.id, p.name]));
    const map = new Map<string, Array<{ id: string; name: string }>>();
    for (const row of daysOff) {
      const list = map.get(row.date) ?? [];
      if (!list.some((p) => p.id === row.teachers_id)) {
        list.push({
          id: row.teachers_id,
          name: nameById.get(row.teachers_id) ?? "Someone",
        });
      }
      map.set(row.date, list);
    }
    return map;
  }, [daysOff, seniorEducators]);

  const countFor = (id: string) => takenBy.get(id)?.size ?? 0;

  function change(teacherId: string, add: string[], remove: string[]) {
    const keys = [...add, ...remove].map((d) => pendingKey(teacherId, d));
    setPending((prev) => new Set([...prev, ...keys]));
    queue.current = queue.current.then(async () => {
      try {
        const res = await fetch("/api/admin/time-off", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ yearId, teacherId, add, remove }),
        });
        const body = await res.json().catch(() => null);
        if (!res.ok) {
          throw new Error(body?.error ?? `Save failed (${res.status})`);
        }
        await onSaved((body as AdminTimeOffUpdateResponse).daysOff);
      } catch (err) {
        console.error("[TimeOffBreaksPanel.change]", err);
        toast.error(err instanceof Error ? err.message : "Couldn't save.");
      } finally {
        setPending((prev) => {
          const next = new Set(prev);
          for (const key of keys) next.delete(key);
          return next;
        });
      }
    });
  }

  if (!selected) return null;

  const taken = takenBy.get(selected.id) ?? new Set<string>();
  const left = allotment - taken.size;

  return (
    <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[17rem_minmax(0,1fr)]">
      <TimeOffPeopleList
        label="Senior Educators"
        people={seniorEducators}
        selectedId={selected.id}
        onSelect={setPickedId}
        summary={(p) => `${countFor(p.id)} of ${allotment} days`}
        meter={(p) => countFor(p.id) / allotment}
      />

      <div className="min-w-0 space-y-5">
        <div>
          <h2 className="text-base font-semibold">{selected.name}</h2>
          <dl className="mt-3 grid grid-cols-3 gap-3">
            <TimeOffStat label="Days taken" value={taken.size} />
            <TimeOffStat
              label="Days left"
              value={left}
              tone={left < 0 ? "warn" : undefined}
            />
            <TimeOffStat label="Allotment" value={allotment} />
          </dl>
          {left <= 0 ? (
            <p className="mt-2 text-sm text-muted-foreground">
              {left === 0
                ? `All ${allotment} days are taken. Uncheck a day to move it.`
                : `${-left} more than the allotment. Uncheck days to bring it back to ${allotment}.`}
            </p>
          ) : null}
        </div>

        {blocks.length === 0 ? (
          <p className="rounded-lg border bg-white px-4 py-8 text-center text-sm text-muted-foreground">
            This school year has no break days yet. Build its calendar under
            Operations → Calendar, and the breaks appear here.
          </p>
        ) : (
          blocks.map((block) => (
            <BreakBlockCard
              key={block.key}
              block={block}
              taken={taken}
              yearLeft={left}
              selectedId={selected.id}
              offOn={offOn}
              isPending={(date) => pending.has(pendingKey(selected.id, date))}
              onChange={(add, remove) => change(selected.id, add, remove)}
            />
          ))
        )}

        {blocks.length > 0 && !data.hasSummer ? (
          <p className="text-sm text-muted-foreground">
            Summer days appear once the next school year has a start date.
          </p>
        ) : null}
      </div>
    </div>
  );
}

function runDates(run: BreakRun): string {
  return `${formatDateUs(run.start)} – ${formatDateUs(run.end)}`;
}

function BreakBlockCard({
  block,
  taken,
  yearLeft,
  selectedId,
  offOn,
  isPending,
  onChange,
}: {
  block: BreakBlock;
  taken: Set<string>;
  yearLeft: number;
  selectedId: string;
  offOn: Map<string, Array<{ id: string; name: string }>>;
  isPending: (date: string) => boolean;
  onChange: (add: string[], remove: string[]) => void;
}) {
  const usage = breakUsage(block, taken);
  const left = Math.min(usage.left, yearLeft);
  const cappedReason =
    usage.left <= yearLeft
      ? `All ${usage.limit} ${block.label} days are taken.`
      : "All of the year's days are taken.";

  return (
    <section className="overflow-hidden rounded-lg border bg-white">
      <header className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 border-b px-4 py-3">
        <h3 className="text-sm font-semibold">{block.label}</h3>
        {block.runs.length === 1 ? (
          <p className="text-sm text-muted-foreground">
            {runDates(block.runs[0])}
          </p>
        ) : null}
        <p
          className={cn(
            "ml-auto text-sm tabular-nums",
            usage.left < 0 ? "text-red-700" : "text-muted-foreground"
          )}
        >
          {usage.taken} of {usage.limit} days taken,{" "}
          {usage.left < 0 ? `${-usage.left} over` : `${usage.left} left`}
        </p>
      </header>
      <div className="grid grid-cols-[repeat(5,minmax(0,1fr))_6.5rem] gap-2 p-4">
        {WEEKDAYS.map((d) => (
          <div
            key={d}
            aria-hidden
            className="text-xs font-medium uppercase tracking-wide text-muted-foreground"
          >
            {d}
          </div>
        ))}
        <div aria-hidden />
        {block.runs.map((run) => (
          <Fragment key={run.key}>
            {block.runs.length > 1 ? (
              <p className="col-span-full pt-1 text-sm">
                <span className="font-medium">{run.label}</span>{" "}
                <span className="text-muted-foreground">{runDates(run)}</span>
              </p>
            ) : null}
            {run.weeks.map((week) => (
              <WeekRow
                key={week.monday}
                week={week}
                taken={taken}
                left={left}
                cappedReason={cappedReason}
                selectedId={selectedId}
                offOn={offOn}
                isPending={isPending}
                onChange={onChange}
              />
            ))}
          </Fragment>
        ))}
      </div>
    </section>
  );
}

function WeekRow({
  week,
  taken,
  left,
  cappedReason,
  selectedId,
  offOn,
  isPending,
  onChange,
}: {
  week: BreakWeek;
  taken: Set<string>;
  /** Days still free in this break. */
  left: number;
  cappedReason: string;
  selectedId: string;
  offOn: Map<string, Array<{ id: string; name: string }>>;
  isPending: (date: string) => boolean;
  onChange: (add: string[], remove: string[]) => void;
}) {
  const takeable = week.days.filter((d) => d && !d.holiday).map((d) => d!.date);
  const missing = takeable.filter((d) => !taken.has(d));
  const wholeWeekTaken = takeable.length > 0 && missing.length === 0;
  const weekBusy = takeable.some(isPending);
  const tooMany = missing.length > left;

  return (
    <>
      {week.days.map((day, i) => {
        if (!day) {
          // A weekday that isn't part of the break (school is in session).
          return (
            <div
              key={`${week.monday}-${i}`}
              aria-hidden
              className="h-16 rounded-md border border-dashed bg-muted/20"
            />
          );
        }
        if (day.holiday) {
          return (
            <div
              key={day.date}
              className="flex h-16 flex-col justify-between rounded-md border bg-muted/40 px-2.5 py-2 text-muted-foreground"
            >
              <span className="text-sm font-medium tabular-nums">
                {shortDay(day.date)}
              </span>
              <span className="text-xs">Holiday</span>
            </div>
          );
        }
        const isTaken = taken.has(day.date);
        const saving = isPending(day.date);
        const capped = !isTaken && left <= 0;
        const others = (offOn.get(day.date) ?? []).filter(
          (p) => p.id !== selectedId
        );
        return (
          <button
            key={day.date}
            type="button"
            aria-pressed={isTaken}
            aria-label={`${WEEKDAYS[i]} ${shortDay(day.date)}${isTaken ? ", taken off" : ""}`}
            disabled={saving || capped}
            title={capped ? cappedReason : undefined}
            onClick={() =>
              isTaken ? onChange([], [day.date]) : onChange([day.date], [])
            }
            className={cn(
              "relative flex h-16 flex-col justify-between rounded-md border px-2.5 py-2 text-left outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed",
              isTaken
                ? "border-primary bg-primary text-primary-foreground hover:bg-primary/90"
                : "bg-white hover:bg-muted/50 disabled:opacity-50 disabled:hover:bg-white"
            )}
          >
            <span className="flex items-center justify-between gap-1">
              <span className="text-sm font-medium tabular-nums">
                {shortDay(day.date)}
              </span>
              {saving ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : isTaken ? (
                <Check className="size-3.5" />
              ) : null}
            </span>
            <span
              className={cn(
                "truncate text-xs",
                isTaken ? "text-primary-foreground/80" : "text-muted-foreground"
              )}
              title={
                others.length > 0
                  ? `Also off: ${others.map((p) => p.name).join(", ")}`
                  : undefined
              }
            >
              {isTaken ? "Off" : ""}
              {others.length > 0
                ? `${isTaken ? " · " : ""}${others.length} other${others.length === 1 ? "" : "s"} off`
                : ""}
            </span>
          </button>
        );
      })}
      <div className="flex h-16 items-center">
        {takeable.length > 1 ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="w-full bg-white"
            disabled={weekBusy || (!wholeWeekTaken && tooMany)}
            title={
              !wholeWeekTaken && tooMany
                ? `Only ${Math.max(left, 0)} ${left === 1 ? "day is" : "days are"} left.`
                : undefined
            }
            onClick={() =>
              wholeWeekTaken ? onChange([], takeable) : onChange(missing, [])
            }
          >
            {wholeWeekTaken ? "Clear Week" : "Take Week"}
          </Button>
        ) : null}
      </div>
    </>
  );
}
