"use client";

import type { ReactNode } from "react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { staffInitials } from "@/components/admin/faculty-detail-sheet";
import { cn } from "@/lib/utils";
import type { TimeOffPerson } from "@/lib/time-off-data";

/**
 * The people column on both time off pages: one row per person with their
 * running total on the right. Picking a row shows that person's
 * calendar (or hours bank) beside it.
 */
export function TimeOffPeopleList({
  label,
  people,
  selectedId,
  onSelect,
  summary,
  meter,
}: {
  /** Names the list for screen readers. */
  label: string;
  people: TimeOffPerson[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** The total shown under each name, e.g. "12 of 35 days". */
  summary: (person: TimeOffPerson) => ReactNode;
  /** 0–1 fill for the bar under the summary; omit for no bar. */
  meter?: (person: TimeOffPerson) => number;
}) {
  return (
    <ul
      aria-label={label}
      className="divide-y overflow-hidden rounded-lg border bg-white"
    >
      {people.map((person) => {
        const selected = person.id === selectedId;
        const fill = meter ? Math.min(Math.max(meter(person), 0), 1) : null;
        return (
          <li key={person.id}>
            <button
              type="button"
              aria-current={selected ? "true" : undefined}
              onClick={() => onSelect(person.id)}
              className={cn(
                "flex w-full items-center gap-3 px-3 py-2.5 text-left outline-none transition-colors focus-visible:bg-muted",
                selected ? "bg-muted" : "hover:bg-muted/40"
              )}
            >
              <Avatar size="sm">
                {person.photoUrl ? (
                  <AvatarImage src={person.photoUrl} alt="" />
                ) : null}
                <AvatarFallback className="text-[9px]">
                  {staffInitials(person.name)}
                </AvatarFallback>
              </Avatar>
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline gap-1.5">
                  <span className="truncate text-sm font-medium">
                    {person.name}
                  </span>
                  {person.archived ? (
                    <span className="shrink-0 text-xs text-muted-foreground">
                      Archived
                    </span>
                  ) : null}
                </span>
                <span className="block text-sm tabular-nums text-muted-foreground">
                  {summary(person)}
                </span>
                {fill !== null ? (
                  <span
                    aria-hidden
                    className="mt-1.5 block h-1 overflow-hidden rounded-full bg-muted-foreground/15"
                  >
                    <span
                      className="block h-full rounded-full bg-foreground/70"
                      style={{ width: `${fill * 100}%` }}
                    />
                  </span>
                ) : null}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** A labelled number at the top of a person's panel. */
export function TimeOffStat({
  label,
  value,
  tone,
}: {
  label: string;
  value: ReactNode;
  tone?: "warn";
}) {
  return (
    <div className="rounded-lg border bg-white px-4 py-3">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd
        className={cn(
          "mt-0.5 text-2xl font-semibold tabular-nums tracking-tight",
          tone === "warn" && "text-red-700"
        )}
      >
        {value}
      </dd>
    </div>
  );
}
