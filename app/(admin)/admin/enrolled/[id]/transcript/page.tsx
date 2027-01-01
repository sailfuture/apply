"use client";

import { useParams, useSearchParams } from "next/navigation";
import { TranscriptEditor } from "@/components/admin/transcript/transcript-editor";

/** One student's transcript. URL: `/admin/enrolled/[id]/transcript?yearId=X`,
 *  opened from the Transcript card on the enrolled student page. */
export default function StudentTranscriptPage() {
  const { id } = useParams<{ id: string }>();
  const yearId = useSearchParams().get("yearId");
  return <TranscriptEditor studentId={Number(id)} yearId={yearId} />;
}
