"use client";

import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { COURSE_CATALOG, newCourse } from "@/lib/transcript/catalog";
import { gradeCourse, gradeTranscript, type TermGrade } from "@/lib/transcript/rules";
import {
  shortYear,
  type TranscriptCourse,
  type TranscriptYear,
} from "@/lib/transcript/schema";
import { credits } from "./transcript-stats";

/** "" clears a term, "EXP" marks one at sea, a number is its percentage.
 *  Undefined means it was none of those. */
function parseTerm(raw: string): TermGrade | undefined {
  const v = raw.trim().replace(/%$/, "");
  if (!v) return null;
  if (/^exp$/i.test(v)) return "EXP";
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= 150 ? n : undefined;
}

const cell = "px-1.5 py-2 text-center tabular-nums";
const divide = "border-l";

export function YearTable({
  year,
  editing,
  onChange,
  taken,
}: {
  year: TranscriptYear;
  editing: boolean;
  /** Null removes the year. */
  onChange: (next: TranscriptYear | null) => void;
  /** School years already on the transcript. */
  taken: readonly string[];
}) {
  const totals = gradeTranscript([{ ...year, label: year.schoolYear }]).years[0];
  const setCourse = (i: number, next: TranscriptCourse | null) =>
    onChange({
      ...year,
      courses: year.courses.flatMap((c, j) => (j === i ? (next ? [next] : []) : [c])),
    });
  const add = (course: TranscriptCourse) =>
    onChange({ ...year, courses: [...year.courses, course] });
  const offered = COURSE_CATALOG.filter(
    (c) =>
      (c.grade === year.gradeLevel || c.grade === "") &&
      !year.courses.some((x) => x.name === c.name)
  );

  return (
    <section className="overflow-hidden rounded-xl bg-white ring-1 ring-foreground/10">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
        {editing ? (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium">Grade</span>
            <Input
              aria-label="Grade level"
              defaultValue={year.gradeLevel}
              inputMode="numeric"
              maxLength={2}
              className="h-8 w-12 bg-white text-center"
              onBlur={(e) => {
                const v = e.target.value.trim();
                if (/^([6-9]|1[0-2])$/.test(v)) onChange({ ...year, gradeLevel: v });
                else e.target.value = year.gradeLevel;
              }}
            />
            <Input
              aria-label="School year"
              defaultValue={year.schoolYear}
              className="h-8 w-28 bg-white text-center"
              onBlur={(e) => {
                const v = e.target.value.trim();
                if (v === year.schoolYear) return;
                const [a, b] = v.split("-").map(Number);
                if (/^\d{4}-\d{4}$/.test(v) && b === a + 1 && !taken.includes(v)) {
                  onChange({ ...year, schoolYear: v });
                } else {
                  toast.error("Write a new school year, like 2026-2027.");
                  e.target.value = year.schoolYear;
                }
              }}
            />
            <label className="ml-2 flex items-center gap-2 whitespace-nowrap">
              <Checkbox
                checked={year.inProgress}
                onCheckedChange={(v) => onChange({ ...year, inProgress: v === true })}
              />
              In Progress
            </label>
          </div>
        ) : (
          <h2 className="text-base font-medium">
            Grade {year.gradeLevel}{" "}
            <span className="ml-1 font-normal text-muted-foreground">
              {shortYear(year.schoolYear)}
            </span>
          </h2>
        )}
        <div className="flex items-center gap-4 whitespace-nowrap text-sm text-muted-foreground">
          {year.inProgress ? (
            <span>In Progress</span>
          ) : (
            <span>
              Credits Earned{" "}
              <b className="font-semibold text-foreground">
                {credits(totals.creditsEarned ?? 0)}
              </b>
            </span>
          )}
          {totals.gpa !== null ? (
            <span>
              {year.inProgress ? "GPA to Date" : "GPA"}{" "}
              <b className="font-semibold text-foreground">{totals.gpa.toFixed(2)}</b>
            </span>
          ) : null}
          {editing ? (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`Remove ${year.schoolYear}`}
              onClick={() => onChange(null)}
            >
              <Trash2 className="size-4" />
            </Button>
          ) : null}
        </div>
      </div>

      <div className="overflow-x-auto">
        {/* Fixed columns, so the terms line up from one year to the next. */}
        <table className="w-full min-w-[960px] table-fixed text-sm">
          <colgroup>
            <col />
            {Array.from({ length: 10 }, (_, i) => (
              <col key={i} className="w-[4.25rem]" />
            ))}
            {editing ? <col className="w-11" /> : null}
          </colgroup>
          <thead className="text-xs text-muted-foreground">
            <tr className="[&>th]:pt-2.5 [&>th]:text-center [&>th]:font-medium">
              <th />
              <th colSpan={3} className={cn(divide, "text-foreground")}>
                Semester 1
              </th>
              <th colSpan={4} className={cn(divide, "text-foreground")}>
                Semester 2
              </th>
              <th colSpan={3} className={cn(divide, "text-foreground")}>
                Year
              </th>
              {editing ? <th /> : null}
            </tr>
            <tr className="border-b [&>th]:pb-2 [&>th]:pt-1 [&>th]:font-normal [&>th+th]:text-center">
              <th className="px-4 text-left">Course</th>
              {["T1", "T2", "Grade", "T3", "T4", "T5", "Grade", "Final", "GPA", "Credit"].map(
                (h, i) => (
                  <th key={i} className={cn([0, 3, 7].includes(i) && divide)}>
                    {h}
                  </th>
                )
              )}
              {editing ? <th /> : null}
            </tr>
          </thead>
          <tbody className="divide-y">
            {year.courses.map((c, i) => {
              const g = gradeCourse(c, year.inProgress);
              const termCell = (t: number) => (
                <td
                  key={`t${t}`}
                  className={cn(cell, (t === 0 || t === 2) && divide)}
                >
                  {editing ? (
                    <Input
                      key={String(c.terms[t])}
                      aria-label={`${c.name || "Course"}, Term ${t + 1}`}
                      defaultValue={c.terms[t] ?? ""}
                      className="mx-auto h-8 w-14 bg-white px-1 text-center tabular-nums"
                      onBlur={(e) => {
                        const v = parseTerm(e.target.value);
                        if (v === undefined) {
                          toast.error("Enter a percentage, EXP, or leave it blank.");
                          e.target.value = String(c.terms[t] ?? "");
                        } else if (v === c.terms[t]) {
                          // "exp" or "85.0" over the same grade: show it as stored.
                          e.target.value = String(v ?? "");
                        } else {
                          setCourse(i, {
                            ...c,
                            terms: c.terms.map((x, j) => (j === t ? v : x)),
                          });
                        }
                      }}
                    />
                  ) : typeof c.terms[t] === "number" ? (
                    c.terms[t].toFixed(1)
                  ) : (
                    c.terms[t]
                  )}
                </td>
              );
              const letter = (k: string, v: string | null) => (
                <td key={k} className={cn(cell, "font-semibold text-blue-600")}>
                  {v}
                </td>
              );
              return (
                <tr key={i}>
                  <td className="px-4 py-2">
                    {editing ? (
                      <div className="space-y-1.5">
                        <Input
                          aria-label="Course name"
                          placeholder="Course Name"
                          value={c.name}
                          className="h-8 bg-white font-medium"
                          onChange={(e) => setCourse(i, { ...c, name: e.target.value })}
                        />
                        <div className="flex gap-1.5">
                          <Input
                            aria-label="State course title"
                            placeholder="State Course Title"
                            value={c.stateTitle}
                            className="h-7 min-w-0 flex-1 bg-white text-xs"
                            onChange={(e) =>
                              setCourse(i, { ...c, stateTitle: e.target.value })
                            }
                          />
                          <Input
                            aria-label="State course code"
                            placeholder="Code"
                            value={c.stateCode}
                            className="h-7 w-36 bg-white text-xs tabular-nums"
                            onChange={(e) =>
                              setCourse(i, { ...c, stateCode: e.target.value })
                            }
                          />
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="font-medium">{c.name}</div>
                        <div className="text-xs text-muted-foreground tabular-nums">
                          {[c.stateTitle, c.stateCode].filter(Boolean).join(" · ") || (
                            "No State Course Set"
                          )}
                        </div>
                      </>
                    )}
                  </td>
                  {[termCell(0), termCell(1), letter("s1", g.semester1)]}
                  {[termCell(2), termCell(3), termCell(4), letter("s2", g.semester2)]}
                  <td className={cn(cell, divide, "font-semibold")}>
                    {g.finalPercent === null ? "" : `${g.finalPercent.toFixed(1)}%`}
                  </td>
                  <td className={cell}>{g.gpa?.toFixed(2)}</td>
                  <td className={cell}>
                    {editing ? (
                      <Input
                        key={c.credits}
                        aria-label={`${c.name || "Course"}, credits it is worth`}
                        defaultValue={c.credits}
                        className="mx-auto h-8 w-14 bg-white px-1 text-center tabular-nums"
                        onBlur={(e) => {
                          const n = Number(e.target.value);
                          if (e.target.value.trim() && n >= 0 && n <= 10) {
                            if (n !== c.credits) setCourse(i, { ...c, credits: n });
                          } else e.target.value = String(c.credits);
                        }}
                      />
                    ) : g.creditEarned === null ? (
                      ""
                    ) : (
                      credits(g.creditEarned)
                    )}
                  </td>
                  {editing ? (
                    <td className="pr-2">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Remove ${c.name || "this course"}`}
                        onClick={() => setCourse(i, null)}
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    </td>
                  ) : null}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {editing ? (
        <div className="border-t px-4 py-3">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" className="bg-white">
                <Plus className="size-3.5 mr-1.5" />
                Add Course
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="max-h-80 w-72 overflow-y-auto">
              {offered.map((c) => (
                <DropdownMenuItem key={c.name} onSelect={() => add(newCourse(c))}>
                  {c.name}
                </DropdownMenuItem>
              ))}
              {offered.length ? <DropdownMenuSeparator /> : null}
              <DropdownMenuItem onSelect={() => add(newCourse())}>
                Another Course
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      ) : null}
    </section>
  );
}
