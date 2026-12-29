"use client";

import { useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import useSWR from "swr";
import { Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { TimeOffBreaksPanel } from "@/components/admin/time-off-breaks";
import { TimeOffFlexPanel } from "@/components/admin/time-off-flex";
import { adminFetcher } from "@/lib/admin-fetcher";
import type { AdminTimeOffResponse } from "@/app/api/admin/time-off/route";

/**
 * Staff Time Off — two programs, each for one role (set on
 * Faculty & Staff):
 *
 *   Senior Educators    a yearly allotment of days off, taken only on
 *                       break days. Checked off on a calendar of the
 *                       year's break weeks.
 *   AmeriCorps Members  a flex-time bank of hours earned and used.
 *
 * Everything is for the school year picked in the top bar.
 */
export default function AdminTimeOffPage() {
  const searchParams = useSearchParams();
  const yearId = Number(searchParams.get("yearId")) || 0;
  const { data, error, isLoading, mutate } = useSWR<AdminTimeOffResponse>(
    yearId ? `/api/admin/time-off?yearId=${yearId}` : null,
    adminFetcher
  );
  const [tab, setTab] = useState("senior");

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Staff Time Off</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Senior Educators get {data?.allotment ?? 35} days off each school
          year: one week per break and three for summer. AmeriCorps Members keep a flex-time
          bank.
          {data?.yearName ? ` Showing ${data.yearName}.` : ""}
        </p>
      </div>

      {!yearId ? (
        <Notice>Pick a school year above to see its time off.</Notice>
      ) : !data && error ? (
        <div className="flex flex-col items-center gap-2 rounded-lg border bg-white px-6 py-12 text-center">
          <p className="text-sm font-medium">Time off didn&rsquo;t load</p>
          <p className="max-w-md text-sm text-muted-foreground">
            {error instanceof Error ? error.message : "Something went wrong."}
          </p>
          <Button
            variant="outline"
            className="mt-2 bg-white"
            disabled={isLoading}
            onClick={() => void mutate()}
          >
            {isLoading ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <RefreshCw className="size-3.5" />
            )}
            Try Again
          </Button>
        </div>
      ) : !data ? (
        <div className="flex items-center justify-center py-16">
          <Loader2 className="size-5 animate-spin text-muted-foreground" />
        </div>
      ) : (
        <Tabs value={tab} onValueChange={setTab} className="gap-5">
          <TabsList>
            <TabsTrigger value="senior" className="px-3">
              Senior Educators
            </TabsTrigger>
            <TabsTrigger value="flex" className="px-3">
              AmeriCorps Flex Time
            </TabsTrigger>
          </TabsList>

          <TabsContent value="senior">
            {data.seniorEducators.length === 0 ? (
              <NobodyYet role="Senior Educator" yearId={yearId}>
                Nobody is a Senior Educator yet.
              </NobodyYet>
            ) : (
              <TimeOffBreaksPanel
                data={data}
                yearId={yearId}
                onSaved={(daysOff) =>
                  mutate(
                    (current) => (current ? { ...current, daysOff } : current),
                    { revalidate: false }
                  )
                }
              />
            )}
          </TabsContent>

          <TabsContent value="flex">
            {data.flexStaff.length === 0 ? (
              <NobodyYet role="AmeriCorps Member" yearId={yearId}>
                Nobody is an AmeriCorps Member yet.
              </NobodyYet>
            ) : (
              <TimeOffFlexPanel
                data={data}
                yearId={yearId}
                onChanged={() => mutate()}
              />
            )}
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
}

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-lg border bg-white px-6 py-12 text-center text-sm text-muted-foreground">
      {children}
    </div>
  );
}

function NobodyYet({
  role,
  yearId,
  children,
}: {
  role: string;
  yearId: number;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-lg border bg-white px-6 py-12 text-center">
      <p className="text-sm font-medium">{children}</p>
      <p className="max-w-md text-sm text-muted-foreground">
        Open a person on Faculty &amp; Staff and set their role to {role}.
        They appear here straight away.
      </p>
      <Button asChild variant="outline" className="mt-2 bg-white">
        <Link href={`/admin/faculty?yearId=${yearId}`}>Open Faculty &amp; Staff</Link>
      </Button>
    </div>
  );
}
