import { NextRequest, NextResponse } from "next/server";
import { handleAdminError, requireAdmin } from "@/lib/admin-auth";
import { xano } from "@/lib/xano";
import { parseFlexFields } from "@/lib/time-off";
import type { AdminFlexEntryResponse } from "../route";

/**
 * One flex-time entry.
 *
 *   PATCH  { date, kind, hours, note } — all four, every time.
 *   DELETE — remove the entry.
 *
 * Who the entry belongs to and which year it is filed under never
 * change; an entry on the wrong person is deleted and re-added.
 */

function parseId(raw: string): number | null {
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : null;
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireAdmin();
    const id = parseId((await params).id);
    if (!id) return NextResponse.json({ error: "Invalid id" }, { status: 400 });
    const body = (await req.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Invalid body" }, { status: 400 });
    }
    const fields = parseFlexFields(body);
    if (typeof fields === "string") {
      return NextResponse.json({ error: fields }, { status: 400 });
    }
    // This table's edit endpoint saves an empty string (unlike the
    // generated ones, which drop it), so a cleared note needs no
    // sentinel.
    const entry = await xano.staffFlexTime.update(id, fields);
    const res: AdminFlexEntryResponse = { entry };
    return NextResponse.json(res);
  } catch (err) {
    return handleAdminError(err);
  }
}

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireAdmin();
    const id = parseId((await params).id);
    if (!id) return NextResponse.json({ error: "Invalid id" }, { status: 400 });
    await xano.staffFlexTime.remove(id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleAdminError(err);
  }
}
