"use client";

import { TimeOffFlexPanel } from "@/components/admin/time-off-flex";
import {
  TimeOffNobodyYet,
  TimeOffShell,
  useTimeOff,
} from "@/components/admin/time-off-shell";

/**
 * AmeriCorps Flex Time — a bank of hours earned and used for everyone
 * whose role on Faculty & Staff is AmeriCorps Member. Senior Educators
 * have their own page, Senior Teacher Days Off.
 *
 * Everything is for the school year picked in the top bar.
 */
export default function AdminFlexTimePage() {
  const state = useTimeOff();
  const { yearId, mutate } = state;

  return (
    <TimeOffShell
      title="AmeriCorps Flex Time"
      description="AmeriCorps Members earn hours by working beyond their schedule and use them as time off."
      state={state}
    >
      {(loaded) =>
        loaded.flexStaff.length === 0 ? (
          <TimeOffNobodyYet role="AmeriCorps Member" yearId={yearId}>
            Nobody is an AmeriCorps Member yet.
          </TimeOffNobodyYet>
        ) : (
          <TimeOffFlexPanel
            data={loaded}
            yearId={yearId}
            onChanged={() => mutate()}
          />
        )
      }
    </TimeOffShell>
  );
}
