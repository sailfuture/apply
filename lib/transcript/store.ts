import { getXanoHost } from "@/lib/xano";
import { xanoFetch } from "@/lib/xano-fetch";
import type { TranscriptData } from "./schema";
import type { Signer } from "./signer";
import type { ToddleGradeRow } from "./this-year";

/**
 * Transcripts live in the school-operations Xano workspace, beside the
 * Toddle grades they are built from, in their own API group. Grades are
 * education records, so every endpoint there refuses a request that doesn't
 * carry XANO_TRANSCRIPTS_KEY (see docs/xano/transcripts).
 *
 * Server only: the routes under /api/admin/students/[id]/transcript call
 * these after `requireAdmin`.
 */

export interface TranscriptRecord {
  data: unknown;
  /** Unix ms of the last save; 0 when nothing is saved yet. */
  updated_at: number;
  updated_by: string;
}

export interface TranscriptPrint {
  id: number;
  created_at: number;
  by_name: string;
}

export interface ThisYearGrades {
  /** "2026-2027" */
  school_year: string;
  grades: ToddleGradeRow[];
}

export class TranscriptConflictError extends Error {}

async function call<T>(path: string, body?: unknown): Promise<T> {
  const key = process.env.XANO_TRANSCRIPTS_KEY?.trim();
  if (!key) throw new Error("Transcripts aren't set up yet.");
  const res = await xanoFetch(`${getXanoHost()}/api:sfa-transcripts/${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
  });
  if (!res.ok) {
    // Xano's message can echo what was sent; log the status, not the body.
    console.error(`[transcripts] ${path.split("?")[0]} answered ${res.status}`);
    throw new Error("The transcript records didn't answer. Try again.");
  }
  return res.json() as Promise<T>;
}

export const transcriptStore = {
  get: (studentId: number) =>
    call<{ transcript: TranscriptRecord | null; prints: TranscriptPrint[] }>(
      `transcript?registration_students_id=${studentId}`
    ),

  /** Saves the whole transcript and keeps the copy it replaces. Refuses
   *  when someone else saved since `seenAt`. */
  async save(
    studentId: number,
    data: TranscriptData,
    seenAt: number,
    by: string
  ): Promise<TranscriptRecord> {
    const out = await call<{ saved: boolean; transcript: TranscriptRecord }>(
      "transcript",
      {
        registration_students_id: studentId,
        data,
        seen_at: seenAt,
        by_name: by,
      }
    );
    if (!out.saved) {
      throw new TranscriptConflictError(
        `${out.transcript.updated_by || "Someone"} saved this transcript while you were editing. Reload to see their changes.`
      );
    }
    return out.transcript;
  },

  /** Logs an official copy, with the grades and the signer it printed. */
  logPrint: (
    studentId: number,
    data: TranscriptData & { signer: Signer },
    by: string
  ) =>
    call<TranscriptPrint>("transcript_print", {
      registration_students_id: studentId,
      data,
      by_name: by,
    }),

  thisYear: (toddleId: string) =>
    call<ThisYearGrades>(
      `transcript_this_year?student_toddle_id=${encodeURIComponent(toddleId)}`
    ),
};
