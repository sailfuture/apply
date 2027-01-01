import { NextRequest, NextResponse } from "next/server";
import { handleAdminError, requireAdmin } from "@/lib/admin-auth";
import {
  loadScans,
  loadTranscript,
  studentIdFrom,
} from "@/lib/transcript/load";
import { generateTranscriptPdf, TranscriptScanError } from "@/lib/transcript/pdf";
import { transcriptStore } from "@/lib/transcript/store";

/**
 * The transcript as a PDF, earlier schools' scans included.
 *
 *   GET   a preview, marked as one. Logs nothing.
 *   POST  an official copy. Logged with the grades it printed, before the
 *         file is handed over, so no copy goes out without a record.
 */
export const maxDuration = 60;

const longDate = (iso: string) => {
  const day = /^\d{4}-\d{2}-\d{2}/.exec(iso ?? "")?.[0];
  return day
    ? new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", {
        month: "long",
        day: "numeric",
        year: "numeric",
        timeZone: "UTC",
      })
    : "";
};

async function build(param: string, official: boolean) {
  const { admin } = await requireAdmin();
  const id = studentIdFrom(param);
  if (!id) {
    return NextResponse.json({ error: "Invalid student id" }, { status: 400 });
  }
  const t = await loadTranscript(id);
  if (!t.data?.years.length) {
    return NextResponse.json(
      { error: "Add at least one school year and save first." },
      { status: 409 }
    );
  }
  const latest = t.data.years.reduce((a, b) =>
    b.schoolYear > a.schoolYear ? b : a
  );
  let pdf: Uint8Array;
  try {
    pdf = await generateTranscriptPdf({
      student: {
        name: t.name,
        dateOfBirth: longDate(t.student.date_of_birth),
        gradeLevel: latest.gradeLevel,
      },
      data: t.data,
      scans: await loadScans(t.files, t.data.attachments),
      official,
      printedOn: new Date(),
    });
  } catch (err) {
    if (err instanceof TranscriptScanError) {
      return NextResponse.json({ error: err.message }, { status: 422 });
    }
    throw err;
  }
  if (official) await transcriptStore.logPrint(id, t.data, admin.name);

  const slug =
    t.name
      .normalize("NFD")
      .replace(/[^A-Za-z0-9]+/g, " ")
      .trim()
      .replace(/ /g, "-") || `student-${id}`;
  // Streamed: scans can push the file past Vercel's 4.5 MB cap on a
  // response sent in one piece.
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let i = 0; i < pdf.length; i += 65_536) {
        controller.enqueue(pdf.slice(i, i + 65_536));
      }
      controller.close();
    },
  });
  return new NextResponse(body, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${official ? "attachment" : "inline"}; filename="${slug}-SFA-Transcript${official ? "" : "-Preview"}.pdf"`,
      "Cache-Control": "private, no-store",
    },
  });
}

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Ctx) {
  try {
    return await build((await params).id, false);
  } catch (err) {
    return handleAdminError(err);
  }
}

export async function POST(_req: NextRequest, { params }: Ctx) {
  try {
    return await build((await params).id, true);
  } catch (err) {
    return handleAdminError(err);
  }
}
