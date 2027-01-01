"use client";

import { useState } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import {
  Download,
  FileText,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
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
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { DashboardBreadcrumb } from "@/components/dashboard-breadcrumb";
import type { AdminTranscriptResponse } from "@/app/api/admin/students/[id]/transcript/route";
import type { AdminTranscriptThisYearResponse } from "@/app/api/admin/students/[id]/transcript/this-year/route";
import { adminFetcher } from "@/lib/admin-fetcher";
import { formatDateUs } from "@/lib/us-date";
import {
  emptyTranscript,
  gradeSaved,
  isAttached,
  REQUIREMENT_STATUSES,
  type TranscriptData,
  type TranscriptYear,
} from "@/lib/transcript/schema";
import { COURSE_CATALOG } from "@/lib/transcript/catalog";
import { SIGNERS } from "@/lib/transcript/signer";
import { mergeThisYear } from "@/lib/transcript/this-year";
import { shortDate, TranscriptStats } from "./transcript-stats";
import { YearTable } from "./year-table";

const OTHER = "other";

const nextSchoolYear = (years: readonly TranscriptYear[]) => {
  const first = Math.max(0, ...years.map((y) => Number(y.schoolYear.slice(0, 4))));
  const start = first ? first + 1 : new Date().getFullYear() - 1;
  return `${start}-${start + 1}`;
};

const nextGrade = (years: readonly TranscriptYear[]) =>
  String(Math.min(12, Math.max(8, ...years.map((y) => Number(y.gradeLevel))) + 1));

async function errorFrom(res: Response) {
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  return new Error(body?.error ?? `Request failed (${res.status})`);
}

export function TranscriptEditor({
  studentId,
  yearId,
}: {
  studentId: number;
  yearId: string | null;
}) {
  const api = `/api/admin/students/${studentId}/transcript`;
  const { data, error, mutate } = useSWR<AdminTranscriptResponse>(
    Number.isInteger(studentId) ? api : null,
    adminFetcher,
    // A background refetch must not move the page under someone editing.
    { revalidateOnFocus: false }
  );
  const [draft, setDraft] = useState<TranscriptData | null>(null);
  const [busy, setBusy] = useState<"save" | "toddle" | "print" | null>(null);
  const [confirmPrint, setConfirmPrint] = useState(false);
  const [signerPick, setSignerPick] = useState("0");
  const [otherSigner, setOtherSigner] = useState({ name: "", title: "" });
  const signer = signerPick === OTHER ? otherSigner : SIGNERS[Number(signerPick)];
  const signerReady = !!signer.name.trim() && !!signer.title.trim();

  const query = yearId ? `?yearId=${yearId}` : "";
  const crumbs = (name?: string) => (
    <DashboardBreadcrumb
      items={[
        { label: "Enrolled Students", href: `/admin/enrolled${query}` },
        ...(name
          ? [{ label: name, href: `/admin/enrolled/${studentId}${query}` }]
          : []),
        { label: "Transcript" },
      ]}
    />
  );

  if (!data) {
    return (
      <div className="p-6 space-y-6">
        {crumbs()}
        {error ? (
          <div className="rounded-lg border bg-white px-6 py-12 text-center text-sm text-muted-foreground">
            {error instanceof Error ? error.message : "Couldn’t load it."}
          </div>
        ) : (
          <>
            <Skeleton className="h-8 w-72" />
            <Skeleton className="h-64 w-full" />
          </>
        )}
      </div>
    );
  }

  const editing = draft !== null;
  const shown = draft ?? data.data ?? emptyTranscript();
  const result = gradeSaved(shown);
  const order = [...shown.years].sort((a, b) =>
    a.schoolYear.localeCompare(b.schoolYear)
  );
  const attached = data.files.filter((f) => isAttached(f, shown.attachments));

  const edit = (patch: Partial<TranscriptData>) =>
    setDraft((d) => ({ ...(d ?? shown), ...patch }));
  const editYear = (schoolYear: string, next: TranscriptYear | null) =>
    setDraft((d) => {
      const from = d ?? shown;
      return {
        ...from,
        years: from.years.flatMap((y) =>
          y.schoolYear === schoolYear ? (next ? [next] : []) : [y]
        ),
      };
    });

  async function run(what: NonNullable<typeof busy>, work: () => Promise<void>) {
    setBusy(what);
    try {
      await work();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setBusy(null);
    }
  }

  const save = () =>
    run("save", async () => {
      const res = await fetch(api, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ data: draft, seenAt: data.updatedAt }),
      });
      if (!res.ok) throw await errorFrom(res);
      await mutate();
      setDraft(null);
      toast.success("Transcript saved.");
    });

  const bringIn = () =>
    run("toddle", async () => {
      const res = await fetch(`${api}/this-year`);
      if (!res.ok) throw await errorFrom(res);
      const fresh = (await res.json()) as AdminTranscriptThisYearResponse;
      if (!fresh.courses.length) {
        toast.info("Toddle has no term grades for this student yet.");
        return;
      }
      const others = shown.years.filter((y) => y.schoolYear !== fresh.schoolYear);
      const year = mergeThisYear(
        shown.years.find((y) => y.schoolYear === fresh.schoolYear),
        fresh.courses,
        { schoolYear: fresh.schoolYear, gradeLevel: gradeFor(fresh.courses, others) }
      );
      edit({ years: [...others, year] });
      toast.success("This year’s grades are in. Check them, then save.");
    });

  const print = () =>
    run("print", async () => {
      const res = await fetch(`${api}/pdf`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ signer }),
      });
      if (!res.ok) throw await errorFrom(res);
      const name =
        /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ??
        "SFA-Transcript.pdf";
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      await mutate();
      toast.success("Official copy downloaded and logged.");
    });

  const spin = <Loader2 className="size-3.5 mr-1.5 animate-spin" />;

  return (
    <div className="p-6 space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1 min-w-0">
          {crumbs(data.student.name)}
          <h1 className="text-2xl font-semibold truncate">Transcript</h1>
          <p className="text-sm text-muted-foreground">
            {data.student.name}
            {data.student.dateOfBirth ? ` · Born ${data.student.dateOfBirth}` : ""}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {data.student.hasToddle ? (
            <Button
              variant="outline"
              size="sm"
              className="bg-white"
              disabled={busy !== null}
              onClick={() => void bringIn()}
            >
              {busy === "toddle" ? spin : <RefreshCw className="size-3.5 mr-1.5" />}
              Get This Year’s Grades
            </Button>
          ) : null}
          {editing ? (
            <>
              <Button
                variant="outline"
                size="sm"
                className="bg-white"
                disabled={busy !== null}
                onClick={() => setDraft(null)}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                className="bg-blue-600 hover:bg-blue-700 text-white"
                disabled={busy !== null}
                onClick={() => void save()}
              >
                {busy === "save" ? spin : null}
                Save Transcript
              </Button>
            </>
          ) : (
            <>
              <Button
                variant="outline"
                size="sm"
                className="bg-white"
                disabled={busy !== null}
                onClick={() => setDraft(structuredClone(shown))}
              >
                <Pencil className="size-3.5 mr-1.5" />
                Edit
              </Button>
              {data.data?.years.length ? (
                <>
                  <Button asChild variant="outline" size="sm" className="bg-white">
                    <a href={`${api}/pdf`} target="_blank" rel="noreferrer">
                      <FileText className="size-3.5 mr-1.5" />
                      Preview
                    </a>
                  </Button>
                  <Button
                    size="sm"
                    className="bg-blue-600 hover:bg-blue-700 text-white"
                    disabled={busy !== null}
                    onClick={() => setConfirmPrint(true)}
                  >
                    {busy === "print" ? (
                      spin
                    ) : (
                      <Download className="size-3.5 mr-1.5" />
                    )}
                    Official Copy
                  </Button>
                </>
              ) : null}
            </>
          )}
        </div>
      </div>

      <div className="rounded-xl bg-white px-4 py-4 ring-1 ring-foreground/10">
        <TranscriptStats
          result={result}
          updatedAt={data.updatedAt}
          prints={data.prints}
        />
      </div>

      {order.map((year) => (
        <YearTable
          key={year.schoolYear}
          year={year}
          editing={editing}
          onChange={(next) => editYear(year.schoolYear, next)}
          taken={shown.years.map((y) => y.schoolYear)}
        />
      ))}
      {!order.length && !editing ? (
        <div className="rounded-lg border bg-white px-6 py-12 text-center text-sm text-muted-foreground">
          No grades have been added yet. Get this year’s from Toddle, or press
          Edit to add a school year.
        </div>
      ) : null}
      {editing ? (
        <Button
          variant="outline"
          size="sm"
          className="bg-white"
          onClick={() =>
            edit({
              years: [
                ...shown.years,
                {
                  gradeLevel: nextGrade(shown.years),
                  schoolYear: nextSchoolYear(shown.years),
                  inProgress: false,
                  courses: [],
                },
              ],
            })
          }
        >
          <Plus className="size-3.5 mr-1.5" />
          Add School Year
        </Button>
      ) : null}

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <div className="space-y-6">
          <Panel title="Student Details">
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                label="Entered SFA"
                type="date"
                editing={editing}
                value={shown.enteredDate}
                display={formatDateUs(shown.enteredDate)}
                onChange={(enteredDate) => edit({ enteredDate })}
              />
              <TextField
                label="Expected Graduation"
                placeholder="July 2027"
                editing={editing}
                value={shown.expectedGraduation}
                onChange={(expectedGraduation) => edit({ expectedGraduation })}
              />
              <TextField
                label="Transfer Credits"
                type="number"
                editing={editing}
                value={shown.transferCredits ? String(shown.transferCredits) : ""}
                onChange={(v) => edit({ transferCredits: Number(v) || 0 })}
              />
              <TextField
                label="Earlier School"
                editing={editing}
                value={shown.transferSchool}
                onChange={(transferSchool) => edit({ transferSchool })}
              />
            </div>
          </Panel>

          <Panel title="Earlier Transcripts">
            {data.files.length ? (
              <ul className="-my-1 divide-y">
                {data.files.map((f) => (
                  <li key={f.path} className="flex items-center gap-3 py-2.5">
                    <Checkbox
                      aria-label={`Add ${f.name} to the transcript`}
                      disabled={!editing}
                      checked={isAttached(f, shown.attachments)}
                      onCheckedChange={(v) =>
                        edit({
                          attachments: {
                            ...shown.attachments,
                            [f.path]: v === true,
                          },
                        })
                      }
                    />
                    <span className="min-w-0 flex-1 truncate text-sm">
                      {f.url ? (
                        <a
                          href={f.url}
                          target="_blank"
                          rel="noreferrer"
                          className="hover:underline"
                        >
                          {f.name}
                        </a>
                      ) : (
                        f.name
                      )}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {f.confirmed ? "Confirmed" : "Not Confirmed"}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">
                Upload scans under Documents to Review on the student’s profile.
                They print at the end of the transcript.
              </p>
            )}
          </Panel>
        </div>

        <div className="space-y-6">
          <Panel title="Graduation Requirements">
            <ul className="-my-1 divide-y">
              {shown.requirements.map((r, i) => (
                <li
                  key={r.label}
                  className="flex min-h-10 items-center justify-between gap-3 py-1.5 text-sm"
                >
                  <span>{r.label}</span>
                  {editing ? (
                    <Select
                      value={r.status}
                      onValueChange={(status) =>
                        edit({
                          requirements: shown.requirements.map((x, j) =>
                            j === i
                              ? { ...x, status: status as typeof r.status }
                              : x
                          ),
                        })
                      }
                    >
                      <SelectTrigger size="sm" className="w-32 bg-white">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {REQUIREMENT_STATUSES.map((s) => (
                          <SelectItem key={s} value={s}>
                            {s}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : (
                    <span className="text-muted-foreground">{r.status}</span>
                  )}
                </li>
              ))}
            </ul>
          </Panel>

          <Panel title="Official Copies">
            {data.prints.length ? (
              <ul className="-my-1 divide-y text-sm">
                {data.prints.map((p) => (
                  <li key={p.id} className="flex justify-between gap-3 py-2.5">
                    <span>{shortDate(p.created_at)}</span>
                    <span className="text-muted-foreground">{p.by_name}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">
                Every official copy is listed here with who made it.
              </p>
            )}
          </Panel>
        </div>
      </div>

      <AlertDialog open={confirmPrint} onOpenChange={setConfirmPrint}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Make an Official Copy?</AlertDialogTitle>
            <AlertDialogDescription>
              It downloads as a PDF to print and sign, and it’s logged under your
              name.{" "}
              {attached.length
                ? `${attached.length} earlier transcript ${attached.length === 1 ? "file prints" : "files print"} at the end.`
                : "No earlier transcripts are attached."}
              {shown.transferCredits && !attached.length
                ? " This student has transfer credits, so check that their earlier transcript is uploaded."
                : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-4">
            <Field>
              <FieldLabel htmlFor="transcript-signer" className="text-xs">
                Signed By
              </FieldLabel>
              <Select value={signerPick} onValueChange={setSignerPick}>
                <SelectTrigger id="transcript-signer" className="w-full bg-white">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SIGNERS.map((p, i) => (
                    <SelectItem key={p.name} value={String(i)}>
                      {p.name}, {p.title}
                    </SelectItem>
                  ))}
                  <SelectItem value={OTHER}>Someone Else</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            {signerPick === OTHER ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField
                  label="Name"
                  editing
                  value={otherSigner.name}
                  onChange={(name) => setOtherSigner((o) => ({ ...o, name }))}
                />
                <TextField
                  label="Title"
                  editing
                  value={otherSigner.title}
                  onChange={(title) => setOtherSigner((o) => ({ ...o, title }))}
                />
              </div>
            ) : null}
            <p className="text-sm text-muted-foreground">
              Their name and title print under the signature line. The signature
              and date are written by hand.
            </p>
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-blue-600 hover:bg-blue-700 text-white"
              disabled={!signerReady}
              onClick={() => void print()}
            >
              Make Official Copy
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** The grade a set of this year's courses belongs to, from the course list;
 *  otherwise one above the last year on the transcript. */
function gradeFor(
  courses: AdminTranscriptThisYearResponse["courses"],
  others: readonly TranscriptYear[]
): string {
  const votes = new Map<string, number>();
  for (const c of courses) {
    const g = COURSE_CATALOG.find((x) => x.name === c.name)?.grade;
    if (g) votes.set(g, (votes.get(g) ?? 0) + 1);
  }
  const top = [...votes].sort((a, b) => b[1] - a[1])[0];
  return top?.[0] ?? nextGrade(others);
}

function Panel({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <Card className="overflow-hidden gap-0 py-0 bg-white">
      <CardHeader className="py-3 !pb-3 border-b">
        <CardTitle className="text-base">{title}</CardTitle>
      </CardHeader>
      <CardContent className="px-4 py-4">{children}</CardContent>
    </Card>
  );
}

function TextField({
  label,
  value,
  display,
  editing,
  onChange,
  type = "text",
  placeholder,
}: {
  label: string;
  value: string;
  display?: string;
  editing: boolean;
  onChange: (value: string) => void;
  type?: "text" | "date" | "number";
  placeholder?: string;
}) {
  return (
    <Field>
      <FieldLabel className="text-xs">{label}</FieldLabel>
      {editing ? (
        <Input
          type={type}
          value={value}
          placeholder={placeholder}
          {...(type === "number" ? { min: 0, max: 40, step: 0.25 } : {})}
          onChange={(e) => onChange(e.target.value)}
          className="bg-white"
        />
      ) : (
        <p className="flex h-9 items-center text-sm">{(display ?? value) || "—"}</p>
      )}
    </Field>
  );
}
