"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  STAFF_POSITIONS,
  STAFF_ROLES,
  type StaffRole,
} from "@/lib/faculty-apps";
import type { AdminFacultyCreateResponse } from "@/app/api/admin/faculty/route";

/**
 * Add Staff — the four things a record can't exist without. Crew,
 * photo, phone and app access are set afterwards in the person's
 * sheet, which the page opens as soon as the row exists.
 *
 * Adding always looks for a Toddle staff account with the same email
 * and connects it. The checkbox decides what happens when there isn't
 * one: create it, or leave them unconnected for now.
 */
export function FacultyAddDialog({
  onDone,
  onOpenExisting,
}: {
  /** Called with the new row's id on success, null on cancel. May be
   *  async: the Add button keeps its spinner until it resolves. */
  onDone: (createdId: string | null) => void | Promise<void>;
  /** Open the record that already uses this email. */
  onOpenExisting: (id: string) => void;
}) {
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<StaffRole>("Teacher");
  /** "" = not set. */
  const [position, setPosition] = useState("");
  const [createInToddle, setCreateInToddle] = useState(true);
  const [saving, setSaving] = useState(false);
  const [existing, setExisting] = useState<{
    id: string;
    message: string;
    archived: boolean;
  } | null>(null);

  const valid =
    firstName.trim().length > 0 &&
    lastName.trim().length > 0 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

  async function save() {
    if (!valid || saving) return;
    setSaving(true);
    setExisting(null);
    try {
      const res = await fetch("/api/admin/faculty", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          firstName: firstName.trim(),
          lastName: lastName.trim(),
          email: email.trim().toLowerCase(),
          role,
          position,
          createInToddle,
        }),
      });
      const body = await res.json().catch(() => null);
      if (res.status === 409 && body?.existingId) {
        setExisting({
          id: String(body.existingId),
          message: String(body.error ?? "That email is already on the list."),
          archived: body.archived === true,
        });
        setSaving(false);
        return;
      }
      if (!res.ok) {
        throw new Error(body?.error ?? `Save failed (${res.status})`);
      }
      const created = body as AdminFacultyCreateResponse;
      await onDone(created.member.id);
      const added = `${created.member.name} added.`;
      if (created.toddle.status === "failed") {
        toast.warning(added, {
          description: `Toddle wasn't connected: ${created.toddle.detail}`,
        });
      } else {
        toast.success(added, { description: created.toddle.detail });
      }
    } catch (err) {
      console.error("Failed to add staff member:", err);
      toast.error(err instanceof Error ? err.message : "Couldn't save.");
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !saving && void onDone(null)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add Staff</DialogTitle>
          <DialogDescription>
            Use the school email they sign in with. Crew, headshot and app
            access are set next, on their record.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="new-staff-first">First name</Label>
              <Input
                id="new-staff-first"
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                autoFocus
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="new-staff-last">Last name</Label>
              <Input
                id="new-staff-last"
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="new-staff-email">Email</Label>
            <Input
              id="new-staff-email"
              type="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                setExisting(null);
              }}
              placeholder="first.last@sailfuture.org"
              aria-invalid={!!existing}
              aria-describedby={existing ? "new-staff-email-error" : undefined}
            />
            {existing ? (
              <p id="new-staff-email-error" className="text-sm text-red-700">
                {existing.message}{" "}
                <button
                  type="button"
                  className="font-medium underline underline-offset-2"
                  onClick={() => onOpenExisting(existing.id)}
                >
                  Open their record
                </button>
              </p>
            ) : null}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="new-staff-role">Role</Label>
            <Select value={role} onValueChange={(v) => setRole(v as StaffRole)}>
              <SelectTrigger id="new-staff-role" className="w-full bg-white">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {STAFF_ROLES.map((r) => (
                  <SelectItem key={r} value={r}>
                    {r}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              Admins can open this admin site and get the admin tools in the
              other staff apps.
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="new-staff-position">Position</Label>
            <Select
              value={position || "none"}
              onValueChange={(v) => setPosition(v === "none" ? "" : v)}
            >
              <SelectTrigger id="new-staff-position" className="w-full bg-white">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Not set</SelectItem>
                {STAFF_POSITIONS.map((p) => (
                  <SelectItem key={p} value={p}>
                    {p}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              Senior Teachers get break-week time off. AmeriCorps members get
              a flex-time bank.
            </p>
          </div>
          <div className="flex items-start gap-2.5">
            <Checkbox
              id="new-staff-toddle"
              className="mt-0.5"
              checked={createInToddle}
              onCheckedChange={(v) => setCreateInToddle(v === true)}
            />
            <div>
              <Label htmlFor="new-staff-toddle" className="text-sm font-medium">
                Create a Toddle account if they don&rsquo;t have one
              </Label>
              <p className="text-xs text-muted-foreground">
                An existing Toddle account with this email is connected either
                way.
              </p>
            </div>
          </div>
        </div>
        <DialogFooter className="gap-2">
          <Button
            variant="outline"
            className="bg-white"
            disabled={saving}
            onClick={() => void onDone(null)}
          >
            Cancel
          </Button>
          <Button disabled={!valid || saving} onClick={() => void save()}>
            {saving ? (
              <>
                <Loader2 className="size-3.5 animate-spin" />
                Adding
              </>
            ) : (
              "Add Staff"
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
