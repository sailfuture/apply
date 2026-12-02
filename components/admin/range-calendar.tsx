"use client";

import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * A one-month date-range picker for ranges that have to fit around
 * other ranges — seasons inside a term, terms inside a year. The caller
 * says which dates can start or end the range and which are off limits;
 * blocked dates are greyed out and can't be clicked, so an impossible
 * range can't be picked in the first place.
 *
 * Two chips above the grid say which end the next click sets. Picking a
 * start moves on to the end; the end chip stays selected afterwards, so
 * stretching or shortening a pre-filled range is one click.
 */

export interface RangeCalendarDayInfo {
  /** Nothing about the range can land on or cross this date. */
  blocked?: boolean;
  /** Not a school day — shown muted, still pickable. */
  off?: boolean;
  /** Amber dot: picking this date shares it with a neighbour. */
  shared?: boolean;
  /** Tooltip (who holds the day, why it's blocked). */
  title?: string;
}

const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

function parseIso(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1);
}

function isoOf(y: number, m: number, d: number): string {
  return `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function chipLabel(iso: string): string {
  return parseIso(iso).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

export function RangeCalendar({
  start,
  end,
  onChange,
  min,
  max,
  dayInfo,
  canStart,
  canEnd,
  startNote,
  endNote,
}: {
  start: string;
  end: string;
  onChange: (start: string, end: string) => void;
  /** Months outside [min, max] can't be navigated to. */
  min?: string;
  max?: string;
  dayInfo: (iso: string) => RangeCalendarDayInfo;
  /** Can the range begin on this date? */
  canStart: (iso: string) => boolean;
  /** Can a range that begins on `start` end on this date? */
  canEnd: (start: string, iso: string) => boolean;
  /** Small line under each chip ("from 10:30 AM"). */
  startNote?: string;
  endNote?: string;
}) {
  const [focus, setFocus] = useState<"start" | "end">(start ? "end" : "start");
  const first = start || min || "";
  const initial = first ? parseIso(first) : new Date();
  const [month, setMonth] = useState({
    y: initial.getFullYear(),
    m: initial.getMonth(),
  });

  const monthKey = isoOf(month.y, month.m, 1).slice(0, 7);
  const canPrev = !min || monthKey > min.slice(0, 7);
  const canNext = !max || monthKey < max.slice(0, 7);
  const step = (delta: number) =>
    setMonth(({ y, m }) => {
      const d = new Date(y, m + delta, 1);
      return { y: d.getFullYear(), m: d.getMonth() };
    });

  const lead = new Date(month.y, month.m, 1).getDay();
  const count = new Date(month.y, month.m + 1, 0).getDate();
  const cells: (string | null)[] = [
    ...Array.from({ length: lead }, () => null),
    ...Array.from({ length: count }, (_, i) => isoOf(month.y, month.m, i + 1)),
  ];

  const outside = (iso: string) =>
    Boolean((min && iso < min) || (max && iso > max));

  /** What a click on `iso` would do right now — null = nothing. */
  function clickResult(iso: string): { start: string; end: string } | null {
    if (outside(iso) || dayInfo(iso).blocked) return null;
    if (focus === "end" && start && iso >= start && canEnd(start, iso)) {
      return { start, end: iso };
    }
    if (!canStart(iso)) return null;
    // A new start keeps the end when the range still holds together.
    const keepEnd = focus === "start" && end && end >= iso && canEnd(iso, end);
    return { start: iso, end: keepEnd ? end : "" };
  }

  function pick(iso: string) {
    const next = clickResult(iso);
    if (!next) return;
    onChange(next.start, next.end);
    setFocus("end");
  }

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-2">
        {(["start", "end"] as const).map((which) => {
          const value = which === "start" ? start : end;
          const note = which === "start" ? startNote : endNote;
          return (
            <button
              key={which}
              type="button"
              onClick={() => {
                setFocus(which);
                if (value) {
                  const d = parseIso(value);
                  setMonth({ y: d.getFullYear(), m: d.getMonth() });
                }
              }}
              className={cn(
                "rounded-md border bg-white px-3 py-1.5 text-left transition-colors",
                focus === which
                  ? "border-primary ring-2 ring-primary/20"
                  : "hover:bg-muted/50"
              )}
            >
              <span className="block text-[11px] text-muted-foreground">
                {which === "start" ? "Starts" : "Ends"}
              </span>
              <span
                className={cn(
                  "block text-sm",
                  value ? "font-medium" : "text-muted-foreground"
                )}
              >
                {value ? chipLabel(value) : "Pick a date"}
              </span>
              {note && value ? (
                <span className="block text-[11px] text-amber-700">{note}</span>
              ) : null}
            </button>
          );
        })}
      </div>

      <div className="rounded-md border bg-white p-2">
        <div className="mb-1 flex items-center justify-between">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7"
            disabled={!canPrev}
            onClick={() => step(-1)}
            aria-label="Previous month"
          >
            <ChevronLeft className="size-4" />
          </Button>
          <span className="text-sm font-medium">
            {new Date(month.y, month.m, 1).toLocaleDateString("en-US", {
              month: "long",
              year: "numeric",
            })}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7"
            disabled={!canNext}
            onClick={() => step(1)}
            aria-label="Next month"
          >
            <ChevronRight className="size-4" />
          </Button>
        </div>
        <div className="grid grid-cols-7 text-center text-[11px] text-muted-foreground">
          {WEEKDAYS.map((w) => (
            <span key={w} className="py-1">
              {w}
            </span>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-y-0.5">
          {cells.map((iso, i) => {
            if (!iso) return <span key={`pad-${i}`} />;
            const info = dayInfo(iso);
            const out = outside(iso);
            const clickable = clickResult(iso) !== null;
            const isStart = iso === start;
            const isEnd = iso === end;
            const inRange = Boolean(start && end && iso > start && iso < end);
            // A neighbour's shareable day only reads as open while the
            // current range could actually reach it.
            const shared = info.shared && (clickable || isStart || isEnd);
            const looksBlocked =
              info.blocked || out || (info.shared && !shared);
            return (
              <button
                key={iso}
                type="button"
                disabled={!clickable}
                title={info.title}
                onClick={() => pick(iso)}
                className={cn(
                  "relative h-8 text-sm tabular-nums transition-colors",
                  isStart || isEnd
                    ? "rounded-md bg-primary font-medium text-primary-foreground"
                    : inRange
                      ? "bg-primary/10"
                      : "rounded-md",
                  !isStart && !isEnd && info.off && "text-muted-foreground/70",
                  !isStart &&
                    !isEnd &&
                    looksBlocked &&
                    "bg-muted/60 text-muted-foreground/40 line-through decoration-muted-foreground/30",
                  !isStart && !isEnd && !inRange && clickable && "hover:bg-muted",
                  !clickable && !isStart && !isEnd && "cursor-not-allowed",
                  !clickable && !looksBlocked && !isStart && !isEnd &&
                    !inRange && "opacity-40"
                )}
              >
                {Number(iso.slice(8))}
                {shared ? (
                  <span
                    className={cn(
                      "absolute bottom-0.5 left-1/2 size-1 -translate-x-1/2 rounded-full",
                      isStart || isEnd ? "bg-amber-300" : "bg-amber-500"
                    )}
                  />
                ) : null}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
