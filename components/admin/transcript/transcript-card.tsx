"use client";

import Link from "next/link";
import useSWR from "swr";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import type { AdminTranscriptResponse } from "@/app/api/admin/students/[id]/transcript/route";
import { adminFetcher } from "@/lib/admin-fetcher";
import { gradeSaved } from "@/lib/transcript/schema";
import { TranscriptStats } from "./transcript-stats";

/** The Transcript card on the enrolled student page: where it stands, and
 *  the way in. */
export function TranscriptCard({
  studentId,
  yearId,
}: {
  studentId: number;
  yearId: string;
}) {
  const { data, error } = useSWR<AdminTranscriptResponse>(
    `/api/admin/students/${studentId}/transcript`,
    adminFetcher,
    { revalidateOnFocus: false }
  );
  return (
    <Card className="overflow-hidden gap-0 py-0 bg-white">
      <CardHeader className="flex items-center justify-between gap-3 py-3 !pb-3 border-b">
        <CardTitle className="text-base">Transcript</CardTitle>
        <Button asChild variant="outline" size="sm" className="bg-white">
          <Link href={`/admin/enrolled/${studentId}/transcript?yearId=${yearId}`}>
            Open Transcript
          </Link>
        </Button>
      </CardHeader>
      <CardContent className="px-4 py-4">
        {error ? (
          <p className="text-sm text-muted-foreground">
            {error instanceof Error ? error.message : "Couldn’t load it."}
          </p>
        ) : !data ? (
          <Skeleton className="h-12 w-full" />
        ) : !data.data?.years.length ? (
          <p className="text-sm text-muted-foreground">
            No grades have been added yet.
          </p>
        ) : (
          <TranscriptStats
            result={gradeSaved(data.data)}
            updatedAt={data.updatedAt}
            prints={data.prints}
          />
        )}
      </CardContent>
    </Card>
  );
}
