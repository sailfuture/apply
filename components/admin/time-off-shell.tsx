"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import useSWR from "swr";
import { Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { adminFetcher } from "@/lib/admin-fetcher";
import type { AdminTimeOffResponse } from "@/app/api/admin/time-off/route";

/** The time off data for the school year picked in the top bar. */
export function useTimeOff() {
  const searchParams = useSearchParams();
  const yearId = Number(searchParams.get("yearId")) || 0;
  const swr = useSWR<AdminTimeOffResponse>(
    yearId ? `/api/admin/time-off?yearId=${yearId}` : null,
    adminFetcher
  );
  return { yearId, ...swr };
}

/**
 * The frame shared by Senior Teacher Days Off and AmeriCorps Flex Time:
 * title, one line on how the program works, and the no-year, loading
 * and error states. The page itself renders once the data is in.
 */
export function TimeOffShell({
  title,
  description,
  state,
  children,
}: {
  title: string;
  description: ReactNode;
  state: ReturnType<typeof useTimeOff>;
  children: (data: AdminTimeOffResponse) => ReactNode;
}) {
  const { yearId, data, error, isLoading, mutate } = state;

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {description}
          {data?.yearName ? ` Showing ${data.yearName}.` : ""}
        </p>
      </div>

      {!yearId ? (
        <div className="rounded-lg border bg-white px-6 py-12 text-center text-sm text-muted-foreground">
          Pick a school year above to see its time off.
        </div>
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
        children(data)
      )}
    </div>
  );
}

/** Shown when nobody holds the program's role. */
export function TimeOffNobodyYet({
  role,
  yearId,
  children,
}: {
  role: string;
  yearId: number;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-lg border bg-white px-6 py-12 text-center">
      <p className="text-sm font-medium">{children}</p>
      <p className="max-w-md text-sm text-muted-foreground">
        Open a person on Faculty &amp; Staff and set their role to {role}.
        They appear here straight away.
      </p>
      <Button asChild variant="outline" className="mt-2 bg-white">
        <Link href={`/admin/faculty?yearId=${yearId}`}>
          Open Faculty &amp; Staff
        </Link>
      </Button>
    </div>
  );
}
