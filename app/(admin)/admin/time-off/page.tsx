"use client";

import { TimeOffBreaksPanel } from "@/components/admin/time-off-breaks";
import {
  TimeOffNobodyYet,
  TimeOffShell,
  useTimeOff,
} from "@/components/admin/time-off-shell";

/**
 * Senior Teacher Days Off — a yearly allotment for everyone whose role
 * on Faculty & Staff is Senior Educator, taken only on break days and
 * checked off on a calendar of the year's break weeks. AmeriCorps
 * Members have their own page, AmeriCorps Flex Time.
 *
 * Everything is for the school year picked in the top bar.
 */
export default function AdminTimeOffPage() {
  const state = useTimeOff();
  const { yearId, data, mutate } = state;

  return (
    <TimeOffShell
      title="Senior Teacher Days Off"
      description={`Senior teachers get ${data?.allotment ?? 35} days off each school year: one week per term break and three for summer.`}
      state={state}
    >
      {(loaded) =>
        loaded.seniorEducators.length === 0 ? (
          <TimeOffNobodyYet role="Senior Educator" yearId={yearId}>
            Nobody is a Senior Educator yet.
          </TimeOffNobodyYet>
        ) : (
          <TimeOffBreaksPanel
            data={loaded}
            yearId={yearId}
            onSaved={(daysOff) =>
              mutate(
                (current) => (current ? { ...current, daysOff } : current),
                { revalidate: false }
              )
            }
          />
        )
      }
    </TimeOffShell>
  );
}
