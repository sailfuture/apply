import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { xano } from "@/lib/xano";
import { photoLibraryStudents } from "@/lib/photo-library-access";

/**
 * The students the photo library lets sign in, for the library's own
 * server: it sends `Authorization: Bearer $PHOTO_LIBRARY_SECRET` (the
 * same value is set on the library's Vercel project) and gets
 * `{ students: string[] }`, the hashed school addresses (see
 * lib/photo-library-access.ts).
 *
 * Fails closed: with the secret unset, nobody gets the list, and the
 * library then lets no student in. Public in proxy.ts because the
 * caller has no Clerk session; the secret is the guard.
 *
 * The students table is read through the Data Cache, which every write
 * to it expires (lib/xano-fetch.ts), so a switch flipped on the School
 * Account card shows here on the next call.
 */
export async function GET(req: NextRequest) {
  const secret = process.env.PHOTO_LIBRARY_SECRET ?? "";
  if (!secret) {
    console.error("[photo-library] PHOTO_LIBRARY_SECRET is not set, so no student is let in.");
    return NextResponse.json({ error: "Not configured" }, { status: 503 });
  }
  const provided = Buffer.from(req.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  if (provided.length !== expected.length || !crypto.timingSafeEqual(provided, expected)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const students = await xano.students.getAll();
    return NextResponse.json(
      { students: photoLibraryStudents(students) },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("[photo-library] Could not read the students:", error);
    return NextResponse.json({ error: "Could not read the students" }, { status: 502 });
  }
}
