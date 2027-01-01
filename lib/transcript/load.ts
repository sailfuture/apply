import { resolvePhotoUrl } from "@/lib/student-photo";
import { xano, type XanoStudent } from "@/lib/xano";
import {
  isAttached,
  transcriptFiles,
  transcriptSchema,
  type TranscriptData,
  type TranscriptFile,
} from "./schema";
import { transcriptStore, type TranscriptPrint } from "./store";
import type { TranscriptScan } from "./pdf";

/** Server side of one student's transcript: the saved record, the student
 *  it belongs to, and the earlier schools' files on their profile. */
export interface LoadedTranscript {
  student: XanoStudent;
  name: string;
  /** Null until someone saves one. */
  data: TranscriptData | null;
  updatedAt: number;
  updatedBy: string;
  prints: TranscriptPrint[];
  files: TranscriptFile[];
}

export async function loadTranscript(
  studentId: number
): Promise<LoadedTranscript> {
  const [student, saved] = await Promise.all([
    xano.students.getById(studentId),
    transcriptStore.get(studentId),
  ]);
  return {
    student,
    name:
      `${student.first_name ?? ""} ${student.last_name ?? ""}`.trim() ||
      `Student #${studentId}`,
    data: saved.transcript ? transcriptSchema.parse(saved.transcript.data) : null,
    updatedAt: saved.transcript?.updated_at ?? 0,
    updatedBy: saved.transcript?.updated_by ?? "",
    prints: saved.prints,
    files: transcriptFiles(student.transcripts, resolvePhotoUrl),
  };
}

const MAX_SCAN_BYTES = 12 * 1024 * 1024;

/** Download the files that print at the end. Any that can't be read stops
 *  the whole transcript: a copy missing a page is worse than none. */
export async function loadScans(
  files: readonly TranscriptFile[],
  attachments: TranscriptData["attachments"]
): Promise<TranscriptScan[]> {
  const vault = new URL(
    process.env.NEXT_PUBLIC_XANO_BASE ?? "https://xsc3-mvx7-r86m.n7e.xano.io"
  ).origin;
  return Promise.all(
    files
      .filter((f) => isAttached(f, attachments))
      .map(async (f) => {
        const fail = () =>
          new Error(`Couldn't open “${f.name}” from the student's profile.`);
        // File details come from the student row; only ever fetch the vault.
        if (!f.url || new URL(f.url, vault).origin !== vault) throw fail();
        const res = await fetch(f.url, {
          cache: "no-store",
          signal: AbortSignal.timeout(20_000),
        }).catch(() => null);
        if (!res?.ok) throw fail();
        const bytes = new Uint8Array(await res.arrayBuffer());
        if (!bytes.length || bytes.length > MAX_SCAN_BYTES) throw fail();
        return { name: f.name, bytes };
      })
  );
}

export function studentIdFrom(param: string): number | null {
  const id = Number(param);
  return Number.isInteger(id) && id > 0 ? id : null;
}
