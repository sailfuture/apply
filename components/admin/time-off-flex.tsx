"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Loader2, Plus, Trash2 } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import {
  TimeOffPeopleList,
  TimeOffStat,
} from "@/components/admin/time-off-people";
import {
  FLEX_HOUR_STEP,
  FLEX_MAX_HOURS,
  FLEX_NOTE_MAX,
  flexTotals,
  formatHours,
  parseFlexHours,
  type FlexKind,
  type StaffFlexRow,
} from "@/lib/time-off";
import type { TimeOffPerson } from "@/lib/time-off-data";
import { formatDateUs } from "@/lib/us-date";
import type { AdminTimeOffResponse } from "@/app/api/admin/time-off/route";

/**
 * AmeriCorps Members' flex time: an hours bank per person. Hours worked beyond
 * the schedule are logged as earned, time taken off as used, and the
 * balance is the difference.
 */

const hoursLabel = (hours: number) =>
  `${formatHours(hours)} ${hours === 1 ? "hr" : "hrs"}`;

/** "+6.5 hrs", "−2 hrs", "0 hrs". A real minus sign, not a hyphen. */
function signedHours(hours: number): string {
  const sign = hours > 0 ? "+" : hours < 0 ? "−" : "";
  return `${sign}${hoursLabel(Math.abs(hours))}`;
}

function todayIso(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function TimeOffFlexPanel({
  data,
  yearId,
  onChanged,
}: {
  data: AdminTimeOffResponse;
  yearId: number;
  /** Refetch the page's data; resolves once the new rows have rendered. */
  onChanged: () => Promise<unknown>;
}) {
  const { flexStaff, flexEntries } = data;
  const [pickedId, setPickedId] = useState<string | null>(null);
  const selected =
    flexStaff.find((p) => p.id === pickedId) ?? flexStaff[0] ?? null;
  /** "new", an entry being edited, or closed. */
  const [editing, setEditing] = useState<StaffFlexRow | "new" | null>(null);

  const entriesBy = useMemo(() => {
    const map = new Map<string, StaffFlexRow[]>();
    for (const row of flexEntries) {
      const list = map.get(row.teachers_id) ?? [];
      list.push(row);
      map.set(row.teachers_id, list);
    }
    return map;
  }, [flexEntries]);

  if (!selected) return null;

  const entries = entriesBy.get(selected.id) ?? [];
  const totals = flexTotals(entries);

  return (
    <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[17rem_minmax(0,1fr)]">
      <TimeOffPeopleList
        label="AmeriCorps Members"
        people={flexStaff}
        selectedId={selected.id}
        onSelect={setPickedId}
        summary={(p) =>
          `${signedHours(flexTotals(entriesBy.get(p.id) ?? []).balance)} banked`
        }
      />

      <div className="min-w-0 space-y-5">
        <div>
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-base font-semibold">{selected.name}</h2>
            <Button
              disabled={selected.archived}
              title={
                selected.archived
                  ? "Archived staff can't get new entries."
                  : undefined
              }
              onClick={() => setEditing("new")}
            >
              <Plus className="size-3.5" />
              Add Entry
            </Button>
          </div>
          <dl className="mt-3 grid grid-cols-3 gap-3">
            <TimeOffStat label="Hours earned" value={formatHours(totals.earned)} />
            <TimeOffStat label="Hours used" value={formatHours(totals.used)} />
            <TimeOffStat
              label="Balance"
              value={signedHours(totals.balance).replace(/ hrs?$/, "")}
              tone={totals.balance < 0 ? "warn" : undefined}
            />
          </dl>
          {totals.balance < 0 ? (
            <p className="mt-2 text-sm text-red-700">
              {hoursLabel(-totals.balance)} more used than earned.
            </p>
          ) : null}
        </div>

        <div className="overflow-hidden rounded-lg border bg-white">
          {entries.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-muted-foreground">
              No flex time logged this school year. Add an entry when they
              work extra hours or take time off.
            </p>
          ) : (
            <Table className="table-fixed text-sm">
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="w-[16%] pl-4">Date</TableHead>
                  <TableHead className="w-[12%]">Type</TableHead>
                  <TableHead className="w-[12%] text-right">Hours</TableHead>
                  <TableHead className="w-[40%] pl-6">Note</TableHead>
                  <TableHead className="w-[20%] pr-4">Logged by</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {entries.map((row) => {
                  const used = row.kind === "used";
                  const hours = Number(row.hours) || 0;
                  return (
                    <TableRow
                      key={row.id}
                      tabIndex={0}
                      className="cursor-pointer hover:bg-muted/30"
                      onClick={() => setEditing(row)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setEditing(row);
                        }
                      }}
                    >
                      <TableCell className="pl-4 tabular-nums">
                        {formatDateUs(row.date)}
                      </TableCell>
                      <TableCell>{used ? "Used" : "Earned"}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {signedHours(used ? -hours : hours).replace(
                          / hrs?$/,
                          ""
                        )}
                      </TableCell>
                      <TableCell className="truncate pl-6 text-muted-foreground">
                        {(row.note ?? "").trim() || "—"}
                      </TableCell>
                      <TableCell className="truncate pr-4 text-muted-foreground">
                        {row.created_by || "—"}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </div>
      </div>

      {editing ? (
        <FlexEntryDialog
          // A fresh form per entry.
          key={editing === "new" ? "new" : editing.id}
          person={selected}
          yearId={yearId}
          entry={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onChanged={onChanged}
        />
      ) : null}
    </div>
  );
}

function FlexEntryDialog({
  person,
  yearId,
  entry,
  onClose,
  onChanged,
}: {
  person: TimeOffPerson;
  yearId: number;
  /** null = a new entry. */
  entry: StaffFlexRow | null;
  onClose: () => void;
  onChanged: () => Promise<unknown>;
}) {
  const [kind, setKind] = useState<FlexKind>(
    entry?.kind === "used" ? "used" : "earned"
  );
  const [date, setDate] = useState(entry?.date ?? todayIso());
  const [hours, setHours] = useState(entry ? formatHours(Number(entry.hours)) : "");
  const [note, setNote] = useState((entry?.note ?? "").trim());
  const [busy, setBusy] = useState<"save" | "delete" | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const parsedHours = parseFlexHours(hours);
  const hoursInvalid = hours.trim() !== "" && parsedHours === null;
  const valid = !!date && parsedHours !== null;

  async function send(url: string, init: RequestInit) {
    const res = await fetch(url, init);
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new Error(body?.error ?? `Request failed (${res.status})`);
  }

  async function save() {
    if (!valid || busy) return;
    setBusy("save");
    try {
      const fields = { date, kind, hours: parsedHours, note: note.trim() };
      await send(
        entry ? `/api/admin/time-off/flex/${entry.id}` : "/api/admin/time-off/flex",
        {
          method: entry ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            entry ? fields : { ...fields, yearId, teacherId: person.id }
          ),
        }
      );
      // Keep the spinner until the new row is in the table.
      await onChanged();
      toast.success(entry ? "Entry saved." : "Entry added.");
      onClose();
    } catch (err) {
      console.error("[FlexEntryDialog.save]", err);
      toast.error(err instanceof Error ? err.message : "Couldn't save.");
      setBusy(null);
    }
  }

  async function remove() {
    if (!entry || busy) return;
    setBusy("delete");
    try {
      await send(`/api/admin/time-off/flex/${entry.id}`, { method: "DELETE" });
      await onChanged();
      toast.success("Entry deleted.");
      onClose();
    } catch (err) {
      console.error("[FlexEntryDialog.remove]", err);
      toast.error(err instanceof Error ? err.message : "Couldn't delete.");
      setBusy(null);
      setConfirmDelete(false);
    }
  }

  return (
    <>
      <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{entry ? "Edit Entry" : "Add Entry"}</DialogTitle>
            <DialogDescription>
              Flex time for {person.name}.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="flex-kind">Type</Label>
              <Select
                value={kind}
                onValueChange={(v) => setKind(v as FlexKind)}
                disabled={!!busy}
              >
                <SelectTrigger id="flex-kind" className="w-full bg-white">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="earned">Earned (worked extra)</SelectItem>
                  <SelectItem value="used">Used (time off)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="flex-date">Date</Label>
                <Input
                  id="flex-date"
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  disabled={!!busy}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="flex-hours">Hours</Label>
                <Input
                  id="flex-hours"
                  type="number"
                  inputMode="decimal"
                  min={FLEX_HOUR_STEP}
                  max={FLEX_MAX_HOURS}
                  step={FLEX_HOUR_STEP}
                  value={hours}
                  onChange={(e) => setHours(e.target.value)}
                  placeholder="2.5"
                  aria-invalid={hoursInvalid}
                  aria-describedby={hoursInvalid ? "flex-hours-error" : undefined}
                  disabled={!!busy}
                />
              </div>
            </div>
            {hoursInvalid ? (
              <p id="flex-hours-error" className="text-sm text-red-700">
                Enter a number of hours between {FLEX_HOUR_STEP} and{" "}
                {FLEX_MAX_HOURS}.
              </p>
            ) : null}
            <div className="space-y-1.5">
              <Label htmlFor="flex-note">Note</Label>
              <Textarea
                id="flex-note"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                maxLength={FLEX_NOTE_MAX}
                rows={3}
                placeholder={
                  kind === "earned"
                    ? "Saturday open house, 9 to 1"
                    : "Left early Friday"
                }
                disabled={!!busy}
              />
            </div>
          </div>
          <DialogFooter className="gap-2 sm:justify-between">
            {entry ? (
              <Button
                variant="outline"
                className="bg-white text-red-600 hover:bg-red-50 hover:text-red-700"
                disabled={!!busy}
                onClick={() => setConfirmDelete(true)}
              >
                <Trash2 className="size-3.5" />
                Delete
              </Button>
            ) : (
              <span />
            )}
            <div className="flex gap-2">
              <Button
                variant="outline"
                className="bg-white"
                disabled={!!busy}
                onClick={onClose}
              >
                Cancel
              </Button>
              <Button disabled={!valid || !!busy} onClick={() => void save()}>
                {busy === "save" ? (
                  <>
                    <Loader2 className="size-3.5 animate-spin" />
                    Saving
                  </>
                ) : entry ? (
                  "Save Changes"
                ) : (
                  "Add Entry"
                )}
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={confirmDelete}
        onOpenChange={(open) => {
          if (!open && busy !== "delete") setConfirmDelete(false);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this entry?</AlertDialogTitle>
            <AlertDialogDescription>
              {entry
                ? `${hoursLabel(Number(entry.hours) || 0)} ${entry.kind === "used" ? "used" : "earned"} on ${formatDateUs(entry.date)} will be removed from ${person.name}'s bank. This can't be undone.`
                : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy === "delete"}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-600 text-white hover:bg-red-700"
              disabled={busy === "delete"}
              onClick={(e) => {
                e.preventDefault();
                void remove();
              }}
            >
              {busy === "delete" ? (
                <>
                  <Loader2 className="size-3.5 animate-spin" />
                  Deleting
                </>
              ) : (
                "Delete"
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
