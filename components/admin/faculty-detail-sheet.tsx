"use client";

import { useMemo, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { toast } from "sonner";
import {
  Archive,
  ArchiveRestore,
  FileUp,
  Link2,
  Loader2,
  RefreshCw,
  Trash2,
} from "lucide-react";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PhoneInput } from "@/components/ui/phone-input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import type { CrewOption, FacultyMember } from "@/lib/faculty";
import {
  roleHasFlexTime,
  roleHasTimeOff,
  STAFF_APPS,
  STAFF_ROLES,
} from "@/lib/faculty-apps";
import type { OutsideResult } from "@/lib/faculty-sync";
import { cn } from "@/lib/utils";
import type { AdminFacultyUpdateResponse } from "@/app/api/admin/faculty/[id]/route";
import type { AdminFacultyPhotoResponse } from "@/app/api/admin/faculty/[id]/photo/route";
import type { AdminFacultyToddleResponse } from "@/app/api/admin/faculty/[id]/toddle/route";

/**
 * Everything editable about one staff member.
 *
 * The form sections (profile, role and access, crew, notifications)
 * collect into one draft and save together with Save Changes, sending
 * only what changed. The photo, the Toddle connection and archive /
 * restore act immediately — each is its own request with its own
 * outcome to report.
 *
 * Every busy flag is held until the refreshed list has rendered
 * (`await onChanged(res.member)`), so a spinner never clears onto stale
 * values.
 */

export function staffInitials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase())
      .join("") || "?"
  );
}

const crewKey = (name: string | null | undefined) =>
  (name ?? "").trim().toLowerCase();

/** Radix Select can't hold an empty value. */
const NONE = "none";

interface Props {
  /** The live row from the list, or null when the sheet is closed. */
  member: FacultyMember | null;
  /** Everyone, to name the leader a crew pick would replace. */
  staff: FacultyMember[];
  /** This year's crews. */
  crews: CrewOption[];
  /** The signed-in admin's own row id. */
  meId: string | null;
  onOpenChange: (open: boolean) => void;
  /** Refetch the list; resolves once the new data has rendered. Pass
   *  the row a write returned and it is put in the list first, so the
   *  sheet shows what was saved even when the refetch behind it fails. */
  onChanged: (updated?: FacultyMember) => Promise<unknown>;
}

export function FacultyDetailSheet({
  member,
  staff,
  crews,
  meId,
  onOpenChange,
  onChanged,
}: Props) {
  return (
    <Sheet open={!!member} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="flex w-full flex-col gap-0 p-0 sm:max-w-xl"
      >
        {member ? (
          // Keyed by person: switching rows starts a fresh draft.
          <FacultyForm
            key={member.id}
            member={member}
            staff={staff}
            crews={crews}
            isSelf={member.id === meId}
            onChanged={onChanged}
          />
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

interface Draft {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  role: string;
  gender: string;
  department: string;
  cardName: string;
  crewsId: number;
  notifyProfessionalism: boolean;
  notifyLunchDetention: boolean;
  /** App switches the admin has flipped in this draft. */
  access: Record<string, boolean>;
}

/** The crew to show selected: this year's crew with the same NAME as
 *  the one the row points at. Crew rows are per school year, so a row
 *  still holding last year's "Crew C" id is this year's Crew C. */
function currentCrewId(member: FacultyMember, crews: CrewOption[]): number {
  if (!member.crewsId) return 0;
  if (crews.some((c) => c.id === member.crewsId)) return member.crewsId;
  return crews.find((c) => crewKey(c.name) === crewKey(member.crewName))?.id ?? 0;
}

function draftFrom(member: FacultyMember, crews: CrewOption[]): Draft {
  return {
    firstName: member.firstName,
    lastName: member.lastName,
    email: member.email,
    phone: member.phone,
    role: member.role,
    gender: member.gender,
    department: member.department,
    cardName: member.cardName,
    crewsId: currentCrewId(member, crews),
    notifyProfessionalism: member.notifyProfessionalism,
    notifyLunchDetention: member.notifyLunchDetention,
    access: {},
  };
}

/** Each app's on/off for a role + stored switches + draft flips. */
function effectiveAccess(
  role: string,
  stored: Record<string, boolean>,
  flipped: Record<string, boolean>
): Record<string, boolean> {
  return Object.fromEntries(
    STAFF_APPS.map((app) => [
      app.key,
      flipped[app.key] ?? stored[app.key] ?? app.defaultFor(role),
    ])
  );
}

type Busy = "save" | "upload" | "remove" | "resend" | "connect" | "archive" | null;

function FacultyForm({
  member,
  staff,
  crews,
  isSelf,
  onChanged,
}: {
  member: FacultyMember;
  staff: FacultyMember[];
  crews: CrewOption[];
  isSelf: boolean;
  onChanged: (updated?: FacultyMember) => Promise<unknown>;
}) {
  const [draft, setDraft] = useState<Draft>(() => draftFrom(member, crews));
  const [busy, setBusy] = useState<Busy>(null);
  const [photoResult, setPhotoResult] = useState<{
    toddle: OutsideResult;
    google: OutsideResult;
  } | null>(null);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [confirmCreateToddle, setConfirmCreateToddle] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));

  const savedAccess = useMemo(
    () => effectiveAccess(member.role, member.appAccess, {}),
    [member.role, member.appAccess]
  );
  const draftAccess = useMemo(
    () => effectiveAccess(draft.role, member.appAccess, draft.access),
    [draft.role, draft.access, member.appAccess]
  );

  /** Only what differs from the saved row — the request body. */
  const changes = useMemo(() => {
    const out: Record<string, unknown> = {};
    const text = (key: "firstName" | "lastName" | "department" | "cardName") => {
      if (draft[key].trim() !== member[key]) out[key] = draft[key].trim();
    };
    text("firstName");
    text("lastName");
    text("department");
    text("cardName");
    if (draft.email.trim().toLowerCase() !== member.email) {
      out.email = draft.email.trim().toLowerCase();
    }
    if (draft.phone !== member.phone) out.phone = draft.phone;
    if (draft.role !== member.role) out.role = draft.role;
    if (draft.gender !== member.gender) out.gender = draft.gender;
    if (draft.crewsId !== currentCrewId(member, crews)) {
      out.crewsId = draft.crewsId;
    }
    if (draft.notifyProfessionalism !== member.notifyProfessionalism) {
      out.notifyProfessionalism = draft.notifyProfessionalism;
    }
    if (draft.notifyLunchDetention !== member.notifyLunchDetention) {
      out.notifyLunchDetention = draft.notifyLunchDetention;
    }
    const accessChanged = STAFF_APPS.some(
      (app) => draftAccess[app.key] !== savedAccess[app.key]
    );
    // A role change re-packs the switches against the new role's
    // defaults even when none of them moved.
    if (accessChanged || out.role !== undefined) out.appAccess = draftAccess;
    return out;
  }, [draft, member, crews, draftAccess, savedAccess]);

  const dirty = Object.keys(changes).length > 0;
  const nameMissing = !draft.firstName.trim() || !draft.lastName.trim();
  const phoneInvalid = draft.phone.length > 0 && draft.phone.length !== 10;
  const canSave = dirty && !nameMissing && !phoneInvalid && busy === null;

  // The person a crew pick would replace as leader.
  const pickedCrew = crews.find((c) => c.id === draft.crewsId) ?? null;
  const currentLeader = pickedCrew
    ? staff.find(
        (s) =>
          s.id !== member.id &&
          !s.archived &&
          crewKey(s.crewName) === crewKey(pickedCrew.name)
      ) ?? null
    : null;
  const crewChanged = draft.crewsId !== currentCrewId(member, crews);

  const identityEdited =
    changes.firstName !== undefined ||
    changes.lastName !== undefined ||
    changes.email !== undefined;

  async function request<T>(url: string, init: RequestInit): Promise<T> {
    const res = await fetch(url, init);
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(body?.error ?? `Request failed (${res.status})`);
    }
    return body as T;
  }

  const json = (method: string, body: unknown): RequestInit => ({
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  async function save() {
    if (!canSave) return;
    setBusy("save");
    try {
      const res = await request<AdminFacultyUpdateResponse>(
        `/api/admin/faculty/${member.id}`,
        json("PATCH", changes)
      );
      await onChanged(res.member);
      setDraft(draftFrom(res.member, crews));
      const notes = [
        ...(res.replaced.length > 0
          ? [`${res.replaced.join(", ")} no longer leads ${res.member.crewName}.`]
          : []),
        ...res.warnings,
      ];
      if (res.warnings.length > 0) {
        toast.warning("Saved, with a problem.", { description: notes.join(" ") });
      } else {
        toast.success("Saved.", {
          description: notes.length > 0 ? notes.join(" ") : undefined,
        });
      }
    } catch (err) {
      console.error("[FacultyForm.save]", err);
      toast.error(err instanceof Error ? err.message : "Couldn't save.");
    } finally {
      setBusy(null);
    }
  }

  function reportPhoto(saved: string, res: AdminFacultyPhotoResponse) {
    setPhotoResult({ toddle: res.toddle, google: res.google });
    const failed = [res.toddle, res.google].filter((r) => r.status === "failed");
    if (failed.length > 0) {
      toast.warning(`${saved} It didn't reach everywhere.`, {
        description: failed.map((r) => r.detail).join(" "),
      });
    } else {
      toast.success(saved);
    }
  }

  async function handleFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // allow re-picking the same file
    if (!file) return;
    setBusy("upload");
    try {
      // HEIC→JPEG (iPhone photos) first, then compress/resize.
      const { convertHeicToJpeg } = await import("@/lib/heic");
      const { compressStudentPhoto } = await import("@/lib/image-compress");
      const prepared = await compressStudentPhoto(await convertHeicToJpeg(file));
      const form = new FormData();
      form.append("file", prepared);
      const res = await request<AdminFacultyPhotoResponse>(
        `/api/admin/faculty/${member.id}/photo`,
        { method: "POST", body: form }
      );
      await onChanged(res.member);
      reportPhoto("Headshot saved.", res);
    } catch (err) {
      console.error("[FacultyForm.handleFile]", err);
      toast.error(err instanceof Error ? err.message : "Couldn't upload the photo.");
    } finally {
      setBusy(null);
    }
  }

  async function removePhoto() {
    setBusy("remove");
    try {
      const res = await request<AdminFacultyPhotoResponse>(
        `/api/admin/faculty/${member.id}/photo`,
        { method: "DELETE" }
      );
      await onChanged(res.member);
      reportPhoto("Headshot removed.", res);
    } catch (err) {
      console.error("[FacultyForm.removePhoto]", err);
      toast.error(err instanceof Error ? err.message : "Couldn't remove the photo.");
    } finally {
      setBusy(null);
    }
  }

  async function resendPhoto() {
    setBusy("resend");
    try {
      const res = await request<AdminFacultyPhotoResponse>(
        `/api/admin/faculty/${member.id}/photo`,
        json("POST", { action: "sync" })
      );
      reportPhoto("Headshot sent.", res);
    } catch (err) {
      console.error("[FacultyForm.resendPhoto]", err);
      toast.error(err instanceof Error ? err.message : "Couldn't send the photo.");
    } finally {
      setBusy(null);
    }
  }

  async function connectToddle(create: boolean) {
    setBusy("connect");
    try {
      const res = await request<AdminFacultyToddleResponse>(
        `/api/admin/faculty/${member.id}/toddle`,
        json("POST", { create })
      );
      if (res.outcome.status === "not_found") {
        // Nothing was changed; ask before creating an account.
        setConfirmCreateToddle(true);
        return;
      }
      if (res.outcome.status === "unconfigured") {
        toast.error(res.outcome.detail);
        return;
      }
      await onChanged(res.member);
      setConfirmCreateToddle(false);
      if (res.photo?.status === "failed") {
        toast.warning(res.outcome.detail, {
          description: `The headshot didn't reach Toddle: ${res.photo.detail}`,
        });
      } else {
        toast.success(res.outcome.detail, {
          description:
            res.photo?.status === "synced"
              ? "Their headshot is now their Toddle photo."
              : undefined,
        });
      }
    } catch (err) {
      console.error("[FacultyForm.connectToddle]", err);
      toast.error(err instanceof Error ? err.message : "Couldn't connect to Toddle.");
    } finally {
      setBusy(null);
    }
  }

  async function setArchived(archived: boolean) {
    setBusy("archive");
    // What the archive is about to switch off, for the toast.
    const hadEmails = member.notifyProfessionalism || member.notifyLunchDetention;
    const ledCrew = member.crewsId ? member.crewName : null;
    try {
      const res = await request<AdminFacultyUpdateResponse>(
        `/api/admin/faculty/${member.id}`,
        json("PATCH", { archived })
      );
      await onChanged(res.member);
      // Archiving turns the email switches and the crew off on the
      // server. Bring the draft along, or it would read as an unsaved
      // edit that Save Changes then tries to turn back on.
      setDraft((d) => ({
        ...d,
        crewsId: currentCrewId(res.member, crews),
        notifyProfessionalism: res.member.notifyProfessionalism,
        notifyLunchDetention: res.member.notifyLunchDetention,
      }));
      setConfirmArchive(false);
      const saved = archived
        ? `${res.member.name} is archived.`
        : `${res.member.name} is active again.`;
      const notes = [
        ...(archived && hadEmails ? ["Their email notifications are off."] : []),
        ...(archived && ledCrew && !res.member.crewsId
          ? [`${ledCrew} has no leader now.`]
          : []),
        ...res.warnings,
      ];
      const description = notes.length > 0 ? notes.join(" ") : undefined;
      if (res.warnings.length > 0) {
        toast.warning(saved, { description });
      } else {
        toast.success(saved, { description });
      }
    } catch (err) {
      console.error("[FacultyForm.setArchived]", err);
      toast.error(err instanceof Error ? err.message : "Couldn't save.");
    } finally {
      setBusy(null);
    }
  }

  const locked = busy !== null;

  // What the archive confirmation promises, as one sentence.
  const archiveSwitchesOff =
    member.notifyProfessionalism ||
    member.notifyLunchDetention ||
    (!!member.crewsId && !!member.crewName);
  const archiveEffectList = [
    "They can no longer sign in to the staff apps",
    ...(member.notifyProfessionalism || member.notifyLunchDetention
      ? ["their email notifications are turned off"]
      : []),
    ...(member.crewsId && member.crewName
      ? [`they stop leading ${member.crewName}`]
      : []),
    ...(member.toddleStaffId ? ["their Toddle account is archived too"] : []),
  ];
  const archiveEffects =
    archiveEffectList.length === 1
      ? archiveEffectList[0]
      : `${archiveEffectList.slice(0, -1).join(", ")}, and ${archiveEffectList.at(-1)}`;

  return (
    <>
      <SheetHeader className="border-b px-5 py-4">
        <SheetTitle className="flex items-center gap-2 pr-8 text-lg">
          <span className="truncate">{member.name}</span>
          {member.archived ? (
            <span className="inline-flex shrink-0 items-center rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider text-muted-foreground ring-1 ring-border">
              Archived
            </span>
          ) : null}
        </SheetTitle>
        <SheetDescription className="truncate">
          {member.email || "No email on file"}
        </SheetDescription>
      </SheetHeader>

      {/* The one scroller. min-h-0 lets it shrink inside the flex
          column so the footer stays pinned. */}
      <div className="min-h-0 flex-1 space-y-7 overflow-y-auto px-5 py-5">
        {/* ── Headshot ─────────────────────────────────────────── */}
        <Section title="Headshot">
          <div className="flex items-start gap-4">
            <div className="size-20 shrink-0 overflow-hidden rounded-full border bg-muted">
              {member.photoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={member.photoUrl}
                  alt=""
                  className="size-full object-cover"
                />
              ) : (
                <div className="flex size-full items-center justify-center text-lg font-medium text-muted-foreground">
                  {staffInitials(member.name)}
                </div>
              )}
            </div>
            <div className="min-w-0 space-y-2">
              <p className="text-sm text-muted-foreground">
                One photo for ID cards and the crew wall. It also becomes their
                Toddle and Gmail profile photo.
              </p>
              <input
                ref={fileRef}
                type="file"
                accept=".jpg,.jpeg,.png,.webp,.heic,.heif"
                className="hidden"
                onChange={handleFile}
                disabled={locked}
              />
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="bg-white"
                  disabled={locked}
                  onClick={() => fileRef.current?.click()}
                >
                  {busy === "upload" ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <FileUp className="size-3.5" />
                  )}
                  {member.photoUrl ? "Replace" : "Upload"}
                </Button>
                {member.photoUrl ? (
                  <>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="bg-white"
                      disabled={locked}
                      onClick={() => void resendPhoto()}
                    >
                      {busy === "resend" ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="size-3.5" />
                      )}
                      Send to Toddle &amp; Gmail
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="bg-white text-red-600 hover:bg-red-50 hover:text-red-700"
                      disabled={locked}
                      onClick={() => void removePhoto()}
                    >
                      {busy === "remove" ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="size-3.5" />
                      )}
                      Remove
                    </Button>
                  </>
                ) : null}
              </div>
            </div>
          </div>
          {photoResult ? (
            <dl className="mt-3 space-y-1 rounded-md border bg-muted/30 px-3 py-2 text-sm">
              <OutcomeRow label="Toddle" result={photoResult.toddle} />
              <OutcomeRow label="Gmail" result={photoResult.google} />
            </dl>
          ) : null}
        </Section>

        {/* ── Profile ──────────────────────────────────────────── */}
        <Section title="Profile">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="First name" htmlFor="faculty-first">
              <Input
                id="faculty-first"
                value={draft.firstName}
                onChange={(e) => set("firstName", e.target.value)}
                aria-invalid={!draft.firstName.trim()}
                disabled={locked}
              />
            </Field>
            <Field label="Last name" htmlFor="faculty-last">
              <Input
                id="faculty-last"
                value={draft.lastName}
                onChange={(e) => set("lastName", e.target.value)}
                aria-invalid={!draft.lastName.trim()}
                disabled={locked}
              />
            </Field>
            <Field
              label="Email"
              htmlFor="faculty-email"
              className="sm:col-span-2"
              hint={
                isSelf
                  ? "This is the address you sign in with, so it can't be changed from your own account."
                  : member.toddleStaffId && identityEdited
                    ? "Saving also updates their name and email in Toddle."
                    : undefined
              }
            >
              <Input
                id="faculty-email"
                type="email"
                value={draft.email}
                onChange={(e) => set("email", e.target.value)}
                disabled={locked || isSelf}
              />
            </Field>
            <Field
              label="Mobile phone"
              htmlFor="faculty-phone"
              hint="Used for staff group texts."
            >
              <PhoneInput
                id="faculty-phone"
                value={draft.phone}
                onChange={(digits) => set("phone", digits)}
                disabled={locked}
              />
            </Field>
            <Field
              label="Title"
              htmlFor="faculty-title"
              hint="How parent notices address them."
            >
              <Select
                value={draft.gender || NONE}
                onValueChange={(v) => set("gender", v === NONE ? "" : v)}
                disabled={locked}
              >
                <SelectTrigger id="faculty-title" className="w-full bg-white">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>Not set</SelectItem>
                  <SelectItem value="male">Mr.</SelectItem>
                  <SelectItem value="female">Ms.</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field label="Department" htmlFor="faculty-department">
              <Input
                id="faculty-department"
                value={draft.department}
                onChange={(e) => set("department", e.target.value)}
                placeholder="Mathematics"
                disabled={locked}
              />
            </Field>
            <Field
              label="Name on ID card"
              htmlFor="faculty-card-name"
              hint="Leave blank to print first and last name."
            >
              <Input
                id="faculty-card-name"
                value={draft.cardName}
                onChange={(e) => set("cardName", e.target.value)}
                placeholder={`${draft.firstName} ${draft.lastName}`.trim()}
                disabled={locked}
              />
            </Field>
          </div>
        </Section>

        {/* ── Role and access ──────────────────────────────────── */}
        <Section
          title="Role and access"
          description="Admins get the admin tools inside each app. The switches decide which apps a person can open at all."
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field
              label="Role"
              htmlFor="faculty-role"
              hint={
                roleHasTimeOff(draft.role)
                  ? "Gets break-week days off, tracked on Senior Teacher Days Off."
                  : roleHasFlexTime(draft.role)
                    ? "Gets a flex-time bank, tracked on AmeriCorps Flex Time."
                    : undefined
              }
            >
              <Select
                value={draft.role || NONE}
                onValueChange={(v) => set("role", v === NONE ? "" : v)}
                disabled={locked}
              >
                <SelectTrigger id="faculty-role" className="w-full bg-white">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {member.role === "" ? (
                    <SelectItem value={NONE} disabled>
                      Not set
                    </SelectItem>
                  ) : null}
                  {STAFF_ROLES.map((r) => (
                    <SelectItem key={r} value={r}>
                      {r}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>
          <ul className="mt-4 divide-y rounded-md border">
            {STAFF_APPS.map((app) => {
              const id = `faculty-app-${app.key}`;
              // Turning off your own Apply access would lock you out
              // of this page; the server refuses it too.
              const ownApply = isSelf && app.key === "apply";
              return (
                <SwitchRow
                  key={app.key}
                  id={id}
                  label={app.label}
                  description={
                    ownApply
                      ? "You can't turn off your own access."
                      : app.description
                  }
                  checked={draftAccess[app.key]}
                  disabled={locked || ownApply}
                  onChange={(on) =>
                    set("access", { ...draft.access, [app.key]: on })
                  }
                />
              );
            })}
          </ul>
          <p className="mt-2 text-sm text-muted-foreground">
            Only Apply checks its switch so far. The other apps still let any
            active staff member in until they are updated to read theirs.
          </p>
        </Section>

        {/* ── Crew ─────────────────────────────────────────────── */}
        <Section
          title="Crew"
          description={
            member.archived
              ? "Archived staff can't lead a crew. Restore them first."
              : "The crew this person leads. Each crew has one leader."
          }
        >
          <Select
            value={String(draft.crewsId)}
            onValueChange={(v) => set("crewsId", Number(v))}
            // An archived person still holding a crew (archived before
            // archiving cleared it) can be taken off it, nothing more.
            disabled={
              locked ||
              crews.length === 0 ||
              (member.archived && !member.crewsId)
            }
          >
            <SelectTrigger
              aria-label="Crew"
              className="w-full bg-white sm:w-56"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="0">No crew</SelectItem>
              {crews.map((c) => (
                <SelectItem key={c.id} value={String(c.id)}>
                  {c.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {crewChanged && pickedCrew && currentLeader ? (
            <p className="mt-2 text-sm text-amber-700">
              {currentLeader.name} leads {pickedCrew.name} now. Saving makes{" "}
              {`${draft.firstName} ${draft.lastName}`.trim() || member.name} the
              leader instead.
            </p>
          ) : null}
        </Section>

        {/* ── Email notifications ──────────────────────────────── */}
        <Section
          title="Email notifications"
          description={
            member.archived
              ? "Archived staff get no emails. Restore them to turn these on."
              : undefined
          }
        >
          {/* Archived: a switch left on from before archiving cleared
              them can still be turned off, but none can be turned on. */}
          <ul className="divide-y rounded-md border">
            <SwitchRow
              id="faculty-notify-scores"
              label="Score reminder"
              description="The 4 PM reminder to enter professionalism scores."
              checked={draft.notifyProfessionalism}
              disabled={
                locked || (member.archived && !member.notifyProfessionalism)
              }
              onChange={(on) => set("notifyProfessionalism", on)}
            />
            <SwitchRow
              id="faculty-notify-lunch"
              label="Lunch detention roster"
              description="Copied on the 11 AM lunch detention list."
              checked={draft.notifyLunchDetention}
              disabled={
                locked || (member.archived && !member.notifyLunchDetention)
              }
              onChange={(on) => set("notifyLunchDetention", on)}
            />
          </ul>
        </Section>

        {/* ── Toddle ───────────────────────────────────────────── */}
        <Section title="Toddle">
          {member.toddleStaffId ? (
            <p className="text-sm text-muted-foreground">
              Connected to their Toddle staff account. Name, email and headshot
              changes made here are sent to Toddle.
            </p>
          ) : (
            <div className="space-y-2">
              <p className="text-sm text-muted-foreground">
                Not connected. Connecting looks for the Toddle staff account
                that uses {member.email || "their email"}.
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="bg-white"
                disabled={locked || !member.email}
                onClick={() => void connectToddle(false)}
              >
                {busy === "connect" ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Link2 className="size-3.5" />
                )}
                Connect to Toddle
              </Button>
            </div>
          )}
        </Section>
      </div>

      <div className="flex items-center justify-between gap-2 border-t px-5 py-3">
        {member.archived ? (
          <Button
            type="button"
            variant="outline"
            className="bg-white"
            disabled={locked}
            onClick={() => void setArchived(false)}
          >
            {busy === "archive" ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <ArchiveRestore className="size-3.5" />
            )}
            Restore
          </Button>
        ) : (
          <Button
            type="button"
            variant="outline"
            className="bg-white text-red-600 hover:bg-red-50 hover:text-red-700"
            disabled={locked || isSelf}
            title={isSelf ? "You can't archive yourself." : undefined}
            onClick={() => setConfirmArchive(true)}
          >
            <Archive className="size-3.5" />
            Archive
          </Button>
        )}
        <Button type="button" disabled={!canSave} onClick={() => void save()}>
          {busy === "save" ? (
            <>
              <Loader2 className="size-3.5 animate-spin" />
              Saving
            </>
          ) : (
            "Save Changes"
          )}
        </Button>
      </div>

      <AlertDialog
        open={confirmArchive}
        onOpenChange={(open) => {
          if (!open && busy !== "archive") setConfirmArchive(false);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Archive {member.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              {archiveEffects}. Their record and history are kept, and you can
              restore them from the Archived list.
              {archiveSwitchesOff
                ? " Notifications and crew stay off after a restore until you set them again."
                : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy === "archive"}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-600 text-white hover:bg-red-700"
              disabled={busy === "archive"}
              onClick={(e) => {
                e.preventDefault();
                void setArchived(true);
              }}
            >
              {busy === "archive" ? (
                <>
                  <Loader2 className="size-3.5 animate-spin" />
                  Archiving
                </>
              ) : (
                "Archive"
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={confirmCreateToddle}
        onOpenChange={(open) => {
          if (!open && busy !== "connect") setConfirmCreateToddle(false);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Create a Toddle account?</AlertDialogTitle>
            <AlertDialogDescription>
              No active Toddle staff account uses {member.email}. Create one for{" "}
              {member.name} with that email? If they already have a Toddle
              account under a different address, cancel and fix the email
              first.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy === "connect"}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={busy === "connect"}
              onClick={(e) => {
                e.preventDefault();
                void connectToddle(true);
              }}
            >
              {busy === "connect" ? (
                <>
                  <Loader2 className="size-3.5 animate-spin" />
                  Creating
                </>
              ) : (
                "Create Account"
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section>
      <h3 className="text-sm font-semibold">{title}</h3>
      {description ? (
        <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>
      ) : null}
      <div className="mt-3">{children}</div>
    </section>
  );
}

function Field({
  label,
  htmlFor,
  hint,
  className,
  children,
}: {
  label: string;
  htmlFor: string;
  hint?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={`space-y-1.5 ${className ?? ""}`}>
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function SwitchRow({
  id,
  label,
  description,
  checked,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  description: string;
  checked: boolean;
  disabled: boolean;
  onChange: (on: boolean) => void;
}) {
  // The whole row is the target, and shows it with a pointer. The
  // switch and its label already toggle on their own, so a click that
  // lands on either is left to them; the row handles everything else.
  // Keyboard and screen readers still go through the switch.
  const cursor = disabled ? "cursor-not-allowed" : "cursor-pointer";
  return (
    <li
      className={cn(
        "flex items-start gap-3 px-3 py-2.5 transition-colors",
        cursor,
        !disabled && "hover:bg-muted/40"
      )}
      onClick={(e) => {
        if (disabled) return;
        if ((e.target as HTMLElement).closest("button, label")) return;
        onChange(!checked);
      }}
    >
      <div className="min-w-0 flex-1">
        <Label htmlFor={id} className={cn("text-sm font-medium", cursor)}>
          {label}
        </Label>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      <Switch
        id={id}
        className={cn("mt-1", cursor)}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onChange}
      />
    </li>
  );
}

const OUTCOME_WORD: Record<OutsideResult["status"], string> = {
  synced: "Updated",
  removed: "Removed",
  skipped: "Not changed",
  failed: "Failed",
};

/** Where the photo did and didn't land, in words — never colour alone. */
function OutcomeRow({ label, result }: { label: string; result: OutsideResult }) {
  return (
    <div className="flex gap-2">
      <dt className="w-14 shrink-0 font-medium">{label}</dt>
      <dd className="min-w-0">
        <span
          className={
            result.status === "failed" ? "font-medium text-red-700" : "font-medium"
          }
        >
          {OUTCOME_WORD[result.status]}.
        </span>{" "}
        <span className="text-muted-foreground">{result.detail}</span>
      </dd>
    </div>
  );
}
