"use client";

import { useMemo, useState } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import { Check, Loader2, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { adminFetcher } from "@/lib/admin-fetcher";
import { cn } from "@/lib/utils";
import type {
  GroupAudienceResponse,
  GroupContact,
} from "@/app/api/admin/messages/group/audience/route";
import { APOSTROPHE_VARIANTS } from "@/lib/search-text";
import { formatUSPhone, toE164 } from "@/lib/phone";

/**
 * Quick group text to a FIXED set of families — the "message this bus
 * stop" / "message all riders" affordance (also reusable anywhere a
 * page already knows exactly who it wants to text). A lean cousin of
 * the event-reminder dialog: the audience arrives as family ids, the
 * group-audience directory supplies names + sendability (opt-outs and
 * missing numbers can't be selected; the send route re-checks
 * server-side), and the send goes through the group blast route so
 * it's personalized, idempotent per dialog session, and lands on each
 * family's thread.
 *
 * Students: when the caller passes `students` (the bus page passes
 * each rider), the dialog also lists every student with their own
 * phone on file, ticked by default, so the text reaches the student
 * directly AND the parent. Each student copy logs on the family's
 * thread. A student is skipped when their number is the parent's
 * (one text there is enough) or the family texted STOP.
 *
 * Callers key this component per context (e.g. by stop name) so a
 * fresh open starts with fresh selection + draft.
 */
export function QuickTextDialog({
  yearId,
  title,
  description,
  families,
  students = [],
  onClose,
}: {
  yearId: number;
  title: string;
  description: string;
  /** The fixed audience — id plus the caller's display name, used as
   *  the fallback when the messaging directory doesn't know the
   *  family (e.g. a mid-application bus elector who hasn't
   *  submitted yet). */
  families: Array<{ id: number; name: string }>;
  /** Students to text on their own phone as well (optional). */
  students?: Array<{
    id: number;
    name: string;
    familyId: number;
    phone: string;
  }>;
  onClose: () => void;
}) {
  const { data, isLoading } = useSWR<GroupAudienceResponse>(
    yearId ? `/api/admin/messages/group/audience?yearId=${yearId}` : null,
    adminFetcher
  );
  // The caller's families, hydrated from the directory. A family the
  // directory doesn't list (no submitted application for the year)
  // still renders — with its real name from the caller and an honest
  // "Not in audience" badge, NOT "No number": their phone may be
  // perfectly valid, the messaging audience just doesn't include
  // them yet.
  const rows = useMemo(() => {
    const byId = new Map<number, GroupContact>();
    for (const c of data?.contacts ?? []) {
      if (c.type === "family") byId.set(c.id, c);
    }
    return families.map((f) => {
      const c = byId.get(f.id);
      return {
        id: f.id,
        name: c?.name ?? f.name ?? `Family #${f.id}`,
        personName: c?.personName ?? "",
        phone: c?.phone ?? "",
        sendable: c?.sendable === true,
        optedOut: c?.optedOut === true,
        inAudience: Boolean(c),
      };
    });
  }, [data, families]);
  const defaultSelected = useMemo(
    () => new Set(rows.filter((r) => r.sendable).map((r) => r.id)),
    [rows]
  );

  // Students with their own number. Sendability mirrors the server
  // (lib/sms/group-send.ts), which re-checks: no number, the parent's
  // number, or a family that texted STOP can't be picked.
  const studentRows = useMemo(() => {
    const familyById = new Map<number, GroupContact>();
    for (const c of data?.contacts ?? []) {
      if (c.type === "family") familyById.set(c.id, c);
    }
    const seen = new Set<number>();
    const out: Array<{
      id: number;
      name: string;
      familyName: string;
      phone: string;
      sendable: boolean;
      reason: string;
    }> = [];
    for (const st of students) {
      if (seen.has(st.id)) continue;
      seen.add(st.id);
      const fam = familyById.get(st.familyId);
      const e164 = toE164(st.phone || null);
      const sameAsParent =
        Boolean(e164) && Boolean(fam) && e164 === toE164(fam?.phone || null);
      const familyOptedOut = fam?.optedOut === true;
      const reason = !e164
        ? "No number"
        : sameAsParent
          ? "Parent's number"
          : familyOptedOut
            ? "Family opted out"
            : "";
      out.push({
        id: st.id,
        name: st.name,
        familyName:
          fam?.name ??
          families.find((f) => f.id === st.familyId)?.name ??
          "",
        phone: st.phone,
        sendable: reason === "",
        reason,
      });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }, [data, students, families]);
  const defaultStudents = useMemo(
    () => new Set(studentRows.filter((r) => r.sendable).map((r) => r.id)),
    [studentRows]
  );
  const [pickedStudents, setPickedStudents] = useState<Set<number> | null>(
    null
  );
  const selectedStudents = pickedStudents ?? defaultStudents;
  const studentsWithPhone = studentRows.filter((r) => r.reason !== "No number");
  // null = "everything sendable" until the admin touches the list.
  const [picked, setPicked] = useState<Set<number> | null>(null);
  const selected = picked ?? defaultSelected;

  const [message, setMessage] = useState("");
  const [query, setQuery] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [sending, setSending] = useState(false);
  // One blast id per dialog mount — retries resume instead of
  // double-texting (the group route's idempotency key).
  const [blastId] = useState(() =>
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `quick-${String(Math.random()).slice(2, 12)}`
  );

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase().replace(APOSTROPHE_VARIANTS, "'");
    return q
      ? rows.filter(
          (r) =>
            r.name.toLowerCase().replace(APOSTROPHE_VARIANTS, "'").includes(q) ||
            r.personName.toLowerCase().replace(APOSTROPHE_VARIANTS, "'").includes(q)
        )
      : rows;
  }, [rows, query]);

  const shownStudents = useMemo(() => {
    const q = query.trim().toLowerCase().replace(APOSTROPHE_VARIANTS, "'");
    return q
      ? studentRows.filter(
          (r) =>
            r.name.toLowerCase().replace(APOSTROPHE_VARIANTS, "'").includes(q) ||
            r.familyName.toLowerCase().replace(APOSTROPHE_VARIANTS, "'").includes(q)
        )
      : studentRows;
  }, [studentRows, query]);

  function toggleStudent(id: number) {
    const next = new Set(selectedStudents);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setPickedStudents(next);
  }

  function toggle(id: number) {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setPicked(next);
  }

  const text = message.trim();
  const segments = text.length === 0 ? 0 : Math.ceil(text.length / 160);
  const total = selected.size + selectedStudents.size;
  const canSend = total > 0 && text.length > 0;
  const who = describeCount(selected.size, selectedStudents.size);

  async function send() {
    if (!canSend || sending) return;
    setSending(true);
    try {
      const res = await fetch("/api/admin/messages/group", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          yearId,
          contacts: [
            ...[...selected].map((id) => ({ type: "family", id })),
            ...[...selectedStudents].map((id) => ({ type: "student", id })),
          ],
          body: text,
          blastId,
        }),
      });
      const result = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(result?.error ?? `Send failed (${res.status})`);
      }
      const sent = Number(result?.sent) || 0;
      const failed = Number(result?.failed) || 0;
      if (failed > 0) {
        // KEEP the dialog open on a partial failure: the blastId
        // lives for this mount, and the group route's resume check
        // skips already-texted families under the SAME blast id — so
        // pressing Send again here retries only the failures.
        // Closing would mint a fresh id on reopen and double-text
        // every success.
        toast.warning(
          `${sent} text${sent === 1 ? "" : "s"} sent — ${failed} failed. Press Send again to retry just the failures.`
        );
        setConfirmOpen(false);
      } else {
        toast.success(`${sent} text${sent === 1 ? "" : "s"} sent.`);
        onClose();
      }
    } catch (err) {
      console.error("Quick text failed:", err);
      toast.error(
        err instanceof Error ? err.message : "Couldn't send the text."
      );
      setConfirmOpen(false);
    } finally {
      setSending(false);
    }
  }

  return (
    <>
      <Dialog open onOpenChange={(o) => !sending && !o && onClose()}>
        <DialogContent className="flex max-h-[85vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl">
          <DialogHeader className="border-b px-5 py-4 pr-12">
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>

          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-4">
            <div className="space-y-1.5">
              <Label className="text-xs">Message</Label>
              <Textarea
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                rows={4}
                placeholder={
                  studentRows.length > 0
                    ? "Type the text every selected parent and student will receive…"
                    : "Type the text every selected family will receive…"
                }
              />
              <p className="text-[11px] text-muted-foreground">
                {"{{first_name}}"} becomes each{" "}
                {studentRows.length > 0 ? "person" : "parent"}&rsquo;s first name
                · {text.length} chars
                {segments > 0
                  ? ` · ${segments} segment${segments === 1 ? "" : "s"}`
                  : ""}
              </p>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  {studentRows.length > 0 ? "Parents" : "Recipients"} (
                  {selected.size} of {rows.length})
                </h3>
                <div className="flex items-center gap-3 text-xs">
                  <button
                    type="button"
                    className="font-medium text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                    onClick={() => setPicked(new Set(defaultSelected))}
                  >
                    Select all
                  </button>
                  {selected.size > 0 ? (
                    <button
                      type="button"
                      className="font-medium text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                      onClick={() => setPicked(new Set())}
                    >
                      Clear
                    </button>
                  ) : null}
                </div>
              </div>
              {rows.length + studentRows.length > 8 ? (
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={
                    studentRows.length > 0
                      ? "Search families and students…"
                      : "Search families…"
                  }
                  type="search"
                  autoComplete="off"
                />
              ) : null}
              {isLoading && !data ? (
                <div className="flex justify-center py-6">
                  <Loader2 className="size-4 animate-spin text-muted-foreground" />
                </div>
              ) : shown.length === 0 ? (
                <p className="py-2 text-sm text-muted-foreground">
                  {query ? "No matching families." : "No families to text."}
                </p>
              ) : (
                <ul className="max-h-56 space-y-0.5 overflow-y-auto overscroll-contain rounded-md border p-1">
                  {shown.map((r) => {
                    const on = selected.has(r.id);
                    return (
                      <li key={r.id}>
                        <button
                          type="button"
                          disabled={!r.sendable}
                          onClick={() => toggle(r.id)}
                          aria-pressed={on}
                          className={cn(
                            "flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm transition-colors",
                            !r.sendable
                              ? "cursor-not-allowed opacity-50"
                              : on
                                ? "bg-muted"
                                : "hover:bg-muted/50"
                          )}
                        >
                          <span
                            className={cn(
                              "flex size-4 shrink-0 items-center justify-center rounded border",
                              on
                                ? "border-foreground bg-foreground text-background"
                                : "border-border bg-white"
                            )}
                          >
                            {on ? <Check className="size-3" /> : null}
                          </span>
                          <span className="min-w-0 flex-1 truncate">
                            {r.name}
                            {r.personName ? (
                              <span className="text-xs text-muted-foreground">
                                {" "}
                                · {r.personName}
                              </span>
                            ) : null}
                          </span>
                          {!r.sendable ? (
                            <span className="shrink-0 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                              {r.optedOut
                                ? "Opted out"
                                : !r.inAudience
                                  ? "Not in audience"
                                  : "No number"}
                            </span>
                          ) : null}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
            {studentRows.length > 0 ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Students ({selectedStudents.size} of{" "}
                    {studentsWithPhone.length} with a number)
                  </h3>
                  <div className="flex items-center gap-3 text-xs">
                    <button
                      type="button"
                      className="font-medium text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                      onClick={() =>
                        setPickedStudents(new Set(defaultStudents))
                      }
                    >
                      Select all
                    </button>
                    {selectedStudents.size > 0 ? (
                      <button
                        type="button"
                        className="font-medium text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                        onClick={() => setPickedStudents(new Set())}
                      >
                        Clear
                      </button>
                    ) : null}
                  </div>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Goes to the student&rsquo;s own phone and shows on the
                  family&rsquo;s thread. Add a number on the student&rsquo;s
                  page to include them.
                </p>
                {isLoading && !data ? null : shownStudents.length === 0 ? (
                  <p className="py-2 text-sm text-muted-foreground">
                    No matching students.
                  </p>
                ) : (
                  <ul className="max-h-56 space-y-0.5 overflow-y-auto overscroll-contain rounded-md border p-1">
                    {shownStudents.map((r) => {
                      const on = selectedStudents.has(r.id);
                      return (
                        <li key={r.id}>
                          <button
                            type="button"
                            disabled={!r.sendable}
                            onClick={() => toggleStudent(r.id)}
                            aria-pressed={on}
                            className={cn(
                              "flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm transition-colors",
                              !r.sendable
                                ? "cursor-not-allowed opacity-50"
                                : on
                                  ? "bg-muted"
                                  : "hover:bg-muted/50"
                            )}
                          >
                            <span
                              className={cn(
                                "flex size-4 shrink-0 items-center justify-center rounded border",
                                on
                                  ? "border-foreground bg-foreground text-background"
                                  : "border-border bg-white"
                              )}
                            >
                              {on ? <Check className="size-3" /> : null}
                            </span>
                            <span className="min-w-0 flex-1 truncate">
                              {r.name}
                              {r.phone && r.sendable ? (
                                <span className="text-xs text-muted-foreground">
                                  {" "}
                                  · {formatUSPhone(r.phone) || r.phone}
                                </span>
                              ) : null}
                            </span>
                            {!r.sendable ? (
                              <span className="shrink-0 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                                {r.reason}
                              </span>
                            ) : null}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            ) : null}
          </div>

          <DialogFooter className="border-t px-5 py-3">
            <Button
              variant="outline"
              size="sm"
              className="bg-white"
              disabled={sending}
              onClick={onClose}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={!canSend || sending}
              onClick={() => setConfirmOpen(true)}
            >
              <Send className="size-3.5 mr-1.5" aria-hidden="true" />
              {total > 0 ? `Send to ${total}` : "Send"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* A group text can't be unsent — restate who + how many before
          anything fires. */}
      <AlertDialog
        open={confirmOpen}
        onOpenChange={(o) => !sending && setConfirmOpen(o)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Send this text to {who}?</AlertDialogTitle>
            <AlertDialogDescription>
              {title}. This can&rsquo;t be unsent.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={sending}>
              Keep editing
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={sending || !canSend}
              onClick={(e) => {
                e.preventDefault();
                void send();
              }}
            >
              {sending ? (
                <>
                  <Loader2 className="size-3.5 mr-1.5 animate-spin" />
                  Sending
                </>
              ) : (
                `Send to ${total}`
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/** "3 families", or "3 families and 4 students" when students are on. */
function describeCount(families: number, students: number): string {
  const f = `${families} ${families === 1 ? "family" : "families"}`;
  if (students === 0) return f;
  const st = `${students} student${students === 1 ? "" : "s"}`;
  return families === 0 ? st : `${f} and ${st}`;
}
