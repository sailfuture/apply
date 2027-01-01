import { NextRequest, NextResponse } from "next/server";
import { handleAdminError, requireAdmin } from "@/lib/admin-auth";
import { formatDob } from "@/lib/dob";
import { loadTranscript, studentIdFrom } from "@/lib/transcript/load";
import {
  transcriptSchema,
  type TranscriptData,
  type TranscriptFile,
} from "@/lib/transcript/schema";
import {
  TranscriptConflictError,
  transcriptStore,
  type TranscriptPrint,
} from "@/lib/transcript/store";

/**
 * One student's transcript.
 *
 *   GET  the saved record, the print log and the transcript files on the
 *        student's profile
 *   PUT  { data, seenAt }  save the whole record; 409 when someone else
 *        saved after `seenAt`
 */
export interface AdminTranscriptResponse {
  student: {
    id: number;
    name: string;
    dateOfBirth: string;
    hasToddle: boolean;
  };
  data: TranscriptData | null;
  updatedAt: number;
  updatedBy: string;
  prints: TranscriptPrint[];
  files: TranscriptFile[];
}

/** Grades are education records: no cache may hold them. */
const NO_STORE = { "Cache-Control": "private, no-store" };

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Ctx) {
  try {
    await requireAdmin();
    const id = studentIdFrom((await params).id);
    if (!id) {
      return NextResponse.json({ error: "Invalid student id" }, { status: 400 });
    }
    const t = await loadTranscript(id);
    return NextResponse.json(
      {
        student: {
          id,
          name: t.name,
          dateOfBirth: formatDob(t.student.date_of_birth),
          hasToddle: !!t.student.toddle_student_id?.trim(),
        },
        data: t.data,
        updatedAt: t.updatedAt,
        updatedBy: t.updatedBy,
        prints: t.prints,
        files: t.files,
      } satisfies AdminTranscriptResponse,
      { headers: NO_STORE }
    );
  } catch (err) {
    return handleAdminError(err);
  }
}

export async function PUT(req: NextRequest, { params }: Ctx) {
  try {
    const { admin } = await requireAdmin();
    const id = studentIdFrom((await params).id);
    if (!id) {
      return NextResponse.json({ error: "Invalid student id" }, { status: 400 });
    }
    const body = (await req.json().catch(() => null)) as {
      data?: unknown;
      seenAt?: unknown;
    } | null;
    const parsed = transcriptSchema.safeParse(body?.data);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message ?? "Something on the page isn't valid",
        },
        { status: 400 }
      );
    }
    const saved = await transcriptStore.save(
      id,
      parsed.data,
      Number(body?.seenAt) || 0,
      admin.name
    );
    return NextResponse.json(
      { updatedAt: saved.updated_at, updatedBy: saved.updated_by },
      { headers: NO_STORE }
    );
  } catch (err) {
    if (err instanceof TranscriptConflictError) {
      return NextResponse.json({ error: err.message }, { status: 409 });
    }
    return handleAdminError(err);
  }
}
