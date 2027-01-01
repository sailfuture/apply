import { z } from "zod";
import {
  gradeTranscript,
  TERMS_PER_YEAR,
  type TranscriptResult,
} from "./rules";

/**
 * What one student's transcript holds, as staff save it. Everything that
 * can be worked out (letters, GPA, credits earned) is left out on purpose:
 * `rules.ts` derives it on screen and on paper from the term grades.
 */

const termGrade = z.union([
  z.number().min(0).max(150),
  z.literal("EXP"),
  z.null(),
]);

const course = z.object({
  /** Course name for the year, e.g. "Prototype Development". */
  name: z.string().trim().min(1, "Every course needs a name").max(120),
  stateTitle: z.string().trim().max(160).default(""),
  stateCode: z.string().trim().max(60).default(""),
  credits: z.number().min(0).max(10),
  terms: z.array(termGrade).length(TERMS_PER_YEAR),
});

const year = z.object({
  gradeLevel: z.string().trim().regex(/^([6-9]|1[0-2])$/, "Pick a grade level"),
  /** "2026-2027" */
  schoolYear: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{4}$/, "Write the school year as 2026-2027"),
  inProgress: z.boolean().default(false),
  courses: z.array(course).max(20),
});

export const REQUIREMENT_STATUSES = [
  "Not Started",
  "In Progress",
  "Completed",
] as const;

const requirement = z.object({
  label: z.string().trim().min(1).max(120),
  status: z.enum(REQUIREMENT_STATUSES),
});

export const transcriptSchema = z.object({
  /** YYYY-MM-DD, or "" when not entered. */
  enteredDate: z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/).default(""),
  /** Free text: "July 2027". */
  expectedGraduation: z.string().trim().max(40).default(""),
  transferCredits: z.number().min(0).max(40).default(0),
  transferSchool: z.string().trim().max(160).default(""),
  requirements: z.array(requirement).max(20).default([]),
  years: z
    .array(year)
    .max(7)
    .default([])
    .refine(
      (ys) => new Set(ys.map((y) => y.schoolYear)).size === ys.length,
      "The same school year is listed twice"
    ),
  /** Which transcript files from the student's profile print at the end,
   *  by file path. A file that isn't listed prints once it is confirmed. */
  attachments: z.record(z.string(), z.boolean()).default({}),
});

export type TranscriptData = z.infer<typeof transcriptSchema>;
export type TranscriptYear = TranscriptData["years"][number];
export type TranscriptCourse = TranscriptYear["courses"][number];

export const DEFAULT_REQUIREMENTS: TranscriptData["requirements"] = [
  "Rite of Passage Expedition",
  "Internship, Terms 1 to 5",
  "Externship, Terms 1 to 5",
  "Business Plan Thesis",
  "Personal Life Map",
  "NWEA Reading, 225 or Higher",
  "NWEA Math, 230 or Higher",
].map((label) => ({ label, status: "Not Started" }));

export const emptyTranscript = (): TranscriptData => ({
  enteredDate: "",
  expectedGraduation: "",
  transferCredits: 0,
  transferSchool: "",
  requirements: DEFAULT_REQUIREMENTS.map((r) => ({ ...r })),
  years: [],
  attachments: {},
});

/** "2026-2027" reads "2026–27" on the page. */
export const shortYear = (schoolYear: string) =>
  schoolYear.replace(/^(\d{4})-\d{2}(\d{2})$/, "$1–$2");

/** One uploaded transcript file from the student's profile. */
export interface TranscriptFile {
  path: string;
  name: string;
  mime: string;
  url: string | null;
  confirmed: boolean;
}

export function transcriptFiles(
  raw: unknown,
  resolveUrl: (file: object) => string | null
): TranscriptFile[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((f): f is Record<string, unknown> => !!f && typeof f === "object")
    .map((f) => ({
      path: String(f.path ?? f.url ?? f.name ?? ""),
      name: String(f.name ?? "Transcript file"),
      mime: String(f.mime ?? ""),
      url: resolveUrl(f),
      confirmed: f.confirmed === true,
    }));
}

export const isAttached = (
  file: Pick<TranscriptFile, "path" | "confirmed">,
  attachments: TranscriptData["attachments"]
) => attachments[file.path] ?? file.confirmed;

/** The saved record worked out: letters, GPA and credits, oldest year first. */
export const gradeSaved = (
  data: Pick<TranscriptData, "years" | "transferCredits">
): TranscriptResult =>
  gradeTranscript(
    [...data.years]
      .sort((a, b) => a.schoolYear.localeCompare(b.schoolYear))
      .map((y) => ({ ...y, label: y.schoolYear })),
    data.transferCredits
  );
