import { xano } from "@/lib/xano";
import { sendSms, type SendSmsInput } from "@/lib/sms/send";
import { tascoAllowsGroupTexts } from "@/lib/sms/audience-rules";
import { buildKnownFamilies, isKnownFamilyLead, type LeadIdentity } from "@/lib/sms/known-families";
import type { SmsProvider } from "@/lib/app-settings";
import { isTwilioConfigured } from "@/lib/twilio";
import { toE164 } from "@/lib/phone";
import { getFacultyByPhone, type FacultyMember } from "@/lib/sms/faculty";
import {
  normPhone,
  phoneFromAdhocId,
  pickAccountHolderParent,
  type SmsContactType,
} from "@/lib/sms/contacts";

/**
 * The group-text engine: one message to an EXPLICIT recipient list,
 * sent now. Shared by the group route (staff pressed Send) and the
 * scheduled-sends cron (staff pressed Send later), so the two can't
 * drift on who is reachable, how a text is personalized, or how a
 * retry resumes.
 *
 * The server never decides WHO — only whether each named contact is
 * reachable right now (number on file, not opted out; `sendSms`
 * re-checks consent as the final authority). Contacts span every
 * record type; each send logs onto that contact's own thread.
 *
 * Idempotency: the caller mints a `blastId`; the batch logs with
 * template `group:<yearId>:<blastId>` and any contact already carrying
 * a non-failed message under that template is skipped — a retry after
 * a timeout resumes instead of double-texting. If the log can't be
 * read to make that check, the blast is refused before any text goes
 * out (`GroupSendError`, status 503).
 */

/**
 * Who a group text can name. Everything the inbox threads on, plus
 * `student`: a student's OWN phone (`registration_students.student_phone`).
 * A student isn't a thread of their own — the text goes to the
 * student's number but logs on their FAMILY's thread with the student
 * id set, so staff see it beside the parent's copy and a reply from
 * the student lands there too (the SMS directory maps student phones
 * to their family).
 */
export type GroupContactType = SmsContactType | "student";

export const CONTACT_TYPES: GroupContactType[] = [
  "family",
  "student",
  "inquiry",
  "camp",
  "visit",
  "tasco",
  // Ad-hoc: staff-typed numbers with no record — id IS the 10-digit
  // phone; sends log with no contact FK and thread by number.
  "adhoc",
];
/** Records of families who haven't applied. */
const LEAD_TYPES = new Set<GroupContactType>(["inquiry", "camp", "visit", "tasco"]);

export const BLAST_ID_RE = /^[\w-]{6,64}$/;
/** Sanity ceiling — one blast is a school's worth of families, not a
 *  marketing list. */
export const MAX_RECIPIENTS = 500;

/**
 * `{{first_name}}` personalization — replaced per recipient at send
 * time with their first name ("there" when the record has none), so
 * one composed blast still reads like a personal text. Keep the
 * pattern in sync with FIRST_NAME_RE in the compose dialog.
 */
const FIRST_NAME_TOKEN_RE = /\{\{\s*first_name\s*\}\}/gi;
function personalize(body: string, firstName: string): string {
  const name = firstName.trim() || "there";
  return body.replace(FIRST_NAME_TOKEN_RE, name);
}

export interface ContactRef {
  type: GroupContactType;
  id: number;
}

/** Strict recipient validation — a malformed entry fails the whole
 *  list, never silently texts the wrong record type. Duplicates
 *  collapse. Returns the list, or the message to show. */
export function parseContacts(raw: unknown): ContactRef[] | string {
  if (!Array.isArray(raw) || raw.length === 0) {
    return "contacts is required — pick at least one recipient";
  }
  if (raw.length > MAX_RECIPIENTS) {
    return `At most ${MAX_RECIPIENTS} recipients per blast`;
  }
  const contacts: ContactRef[] = [];
  const seen = new Set<string>();
  for (const c of raw) {
    const type = (c as { type?: unknown })?.type as GroupContactType;
    const id = Number((c as { id?: unknown })?.id);
    if (!CONTACT_TYPES.includes(type) || !Number.isFinite(id) || id <= 0) {
      return "Each contact must be { type: family|student|inquiry|camp|visit|tasco|adhoc, id: number }";
    }
    const key = `${type}-${id}`;
    if (seen.has(key)) continue; // client double-added — harmless
    seen.add(key);
    contacts.push({ type, id });
  }
  return contacts;
}

export class GroupSendError extends Error {
  status: number;
  constructor(message: string, status = 500) {
    super(message);
    this.name = "GroupSendError";
    this.status = status;
  }
}

export interface GroupSendInput {
  yearId: number;
  contacts: ContactRef[];
  body: string;
  blastId: string;
  author: { email: string; name: string };
  /** The number staff chose to send from; null = the portal's setting. */
  provider?: SmsProvider | null;
}

export interface GroupSendResult {
  matched: number;
  sendable: number;
  sent: number;
  failed: number;
  alreadySent: number;
  skippedOptedOut: number;
  skippedNoPhone: number;
  /** Old lead records of families already enrolled, applied or gone. */
  skippedKnownFamily: number;
}

export async function sendGroupText(input: GroupSendInput): Promise<GroupSendResult> {
  const { yearId, contacts, author } = input;
  const text = input.body.trim();
  const provider = input.provider ?? null;
  // Chosen by hand, so say so up front rather than report every
  // contact as failed.
  if (provider === "twilio" && !isTwilioConfigured()) {
    throw new GroupSendError("The Twilio number isn't set up here, so nothing was sent.", 503);
  }

  // ── Resolve reachability for the named contacts (batch reads —
  //    a few table scans max, never N round-trips) ─────────────────
  const wantStudents = contacts.some((c) => c.type === "student");
  // Student sends need their family's account holder too: the text
  // logs on the family's thread, and a family that texted STOP gets
  // nothing from us, students included.
  const wantFamilies =
    wantStudents || contacts.some((c) => c.type === "family");
  const wantInquiries = contacts.some((c) => c.type === "inquiry");
  const wantCamp = contacts.some((c) => c.type === "camp");
  const wantVisits = contacts.some((c) => c.type === "visit");
  const wantTasco = contacts.some((c) => c.type === "tasco");
  // Faculty ride as ad-hoc numbers; the teachers list puts their first
  // name back for `{{first_name}}`.
  const wantFaculty = contacts.some((c) => c.type === "adhoc");
  const [
    families,
    inquiries,
    campRows,
    waivers,
    tascoRows,
    facultyByPhone,
    studentRows,
  ] = await Promise.all([
      wantFamilies
        ? xano.families.getAllDetails().catch(() => [])
        : Promise.resolve([]),
      wantInquiries
        ? xano.inquiries.getAll().catch(() => [])
        : Promise.resolve([]),
      wantCamp
        ? xano.summerCamp.getAll().catch(() => [])
        : Promise.resolve([]),
      wantVisits
        ? xano.websiteWaivers.getAll().catch(() => [])
        : Promise.resolve([]),
      wantTasco
        ? xano.tascoSummerVisits.getAll().catch(() => [])
        : Promise.resolve([]),
      wantFaculty
        ? getFacultyByPhone()
        : Promise.resolve(new Map<string, FacultyMember>()),
      wantStudents
        ? xano.students.getAll().catch(() => [])
        : Promise.resolve([]),
    ]);
  // Old lead records of families we already have never get a group text,
  // even if an open page or a scheduled send still names them. Fails
  // closed: without this list there is no telling who they are.
  let known = { phones: new Set<string>(), emails: new Set<string>() };
  if (contacts.some((c) => LEAD_TYPES.has(c.type))) {
    try {
      const [allFamilies, fap, srp] = await Promise.all([
        wantFamilies ? families : xano.families.getAllDetails(),
        xano.familyApplicationProgress.getAll(),
        xano.studentRegistrationProgress.getAll(),
      ]);
      // Never empty in production, so an empty read is a bad read.
      if (!allFamilies.length || !fap.length || !srp.length) throw new Error("empty read");
      known = buildKnownFamilies({ families: allFamilies, fap, srp });
    } catch (err) {
      console.error("[group-send] couldn't read enrolled families:", err);
      throw new GroupSendError(
        "Couldn't check which of these families have already applied or enrolled, " +
          "so nothing was sent. Try again in a moment.",
        503
      );
    }
  }
  const knownLead = (
    row: Omit<LeadIdentity, "phone" | "email"> | undefined,
    phone: LeadIdentity["phone"],
    email: LeadIdentity["email"]
  ) => Boolean(row) && isKnownFamilyLead({ ...row, phone, email }, known);

  const studentById = new Map(studentRows.map((s) => [s.id, s]));
  const familyById = new Map(families.map((f) => [f.id, f]));
  const inquiryById = new Map(inquiries.map((i) => [i.id, i]));
  const campById = new Map(campRows.map((c) => [c.id, c]));
  const visitById = new Map(waivers.map((w) => [w.id, w]));
  const tascoById = new Map(tascoRows.map((t) => [t.id, t]));

  interface Target {
    ref: ContactRef;
    send: SendSmsInput;
    /** Recipient's first name for `{{first_name}}` personalization. */
    firstName: string;
    sendable: boolean;
    optedOut: boolean;
    hasPhone: boolean;
    /** Lead records only: already enrolled, applied or withdrawn. */
    knownFamily?: boolean;
    /** Lead records only — the number, so repeats collapse. */
    leadPhone?: string | null;
  }
  const targets: Target[] = contacts.map((ref) => {
    if (ref.type === "student") {
      const student = studentById.get(ref.id);
      const familyId = Number(student?.registration_families_id) || 0;
      const fam = familyId ? familyById.get(familyId) : undefined;
      const parent = pickAccountHolderParent(
        fam?.registration_parents_id ?? []
      );
      const e164 =
        student && student.isArchived !== true
          ? toE164(student.student_phone ?? null)
          : null;
      // Same number as the parent the family copy goes to — one text
      // there is enough, so the student copy is skipped.
      const sameAsParent =
        Boolean(e164) && e164 === toE164(parent?.phone ?? null);
      const optedOut = Boolean(parent?.sms_opted_out_at);
      const hasPhone = Boolean(e164) && !sameAsParent;
      return {
        ref,
        send: {
          // Logs on the family's thread; `studentId` marks it as the
          // student's copy and `to` pins the student's number.
          contact: { type: "family", id: familyId },
          yearId,
          body: text,
          parent: parent ?? null,
          to: e164,
          studentId: ref.id,
          author,
        },
        firstName: student?.first_name ?? "",
        sendable: familyId > 0 && hasPhone && !optedOut,
        optedOut,
        hasPhone,
      };
    }
    // Every other type threads on itself (students were handled above).
    const smsRef = { type: ref.type as SmsContactType, id: ref.id };
    if (ref.type === "family") {
      const fam = familyById.get(ref.id);
      const parent = pickAccountHolderParent(
        fam?.registration_parents_id ?? []
      );
      const e164 = toE164(parent?.phone ?? null);
      const optedOut = Boolean(parent?.sms_opted_out_at);
      return {
        ref,
        send: {
          contact: smsRef,
          yearId,
          body: text,
          // `parent` keeps sendSms's opt-out gate authoritative;
          // `to` pins the resolved number.
          parent: parent ?? null,
          to: e164,
          author,
        },
        firstName: parent?.first_name ?? "",
        sendable: Boolean(e164) && !optedOut,
        optedOut,
        hasPhone: Boolean(e164),
      };
    }
    if (ref.type === "inquiry") {
      const row = inquiryById.get(ref.id);
      const e164 = toE164(String(row?.primary_phone ?? ""));
      const optedOut = row?.messaging_opt_in === false;
      const knownFamily = knownLead(row, row?.primary_phone, row?.primary_email);
      return {
        ref,
        send: { contact: smsRef, yearId, body: text, author },
        firstName: row?.primary_first_name ?? "",
        sendable: Boolean(row) && Boolean(e164) && !optedOut && !knownFamily,
        knownFamily,
        optedOut,
        leadPhone: e164,
        hasPhone: Boolean(e164),
      };
    }
    if (ref.type === "visit") {
      const row = visitById.get(ref.id);
      const e164 = toE164(row?.parent_phone ?? "");
      // The public waiver's marketing checkbox is the texting
      // consent — anything else reads as opted out.
      const optedOut = row?.marketing_opt_in !== true;
      const knownFamily = knownLead(row, row?.parent_phone, row?.parent_email);
      return {
        ref,
        send: { contact: smsRef, yearId, body: text, author },
        firstName: (row?.parent_name ?? "").trim().split(/\s+/)[0] ?? "",
        sendable: Boolean(row) && Boolean(e164) && !optedOut && !knownFamily,
        knownFamily,
        optedOut,
        leadPhone: e164,
        hasPhone: Boolean(e164),
      };
    }
    if (ref.type === "tasco") {
      const row = tascoById.get(ref.id);
      const e164 = toE164(row?.parent_phone ?? "");
      const optedOut = !row || !tascoAllowsGroupTexts(row);
      const knownFamily = knownLead(row, row?.parent_phone, row?.parent_email);
      return {
        ref,
        send: { contact: smsRef, yearId, body: text, author },
        // TASCO rows have no parent name — personalization falls
        // back to "there".
        firstName: "",
        sendable: Boolean(row) && Boolean(e164) && !optedOut && !knownFamily,
        knownFamily,
        optedOut,
        leadPhone: e164,
        hasPhone: Boolean(e164),
      };
    }
    if (ref.type === "adhoc") {
      const phone = phoneFromAdhocId(ref.id);
      const e164 = toE164(phone);
      return {
        ref,
        send: { contact: smsRef, yearId, body: text, author },
        firstName: facultyByPhone.get(phone)?.greetingName ?? "",
        sendable: Boolean(e164),
        optedOut: false,
        hasPhone: Boolean(e164),
      };
    }
    const row = campById.get(ref.id);
    const e164 = toE164(row?.primary_phone ?? "");
    const knownFamily = knownLead(row, row?.primary_phone, row?.primary_email);
    return {
      ref,
      send: { contact: smsRef, yearId, body: text, author },
      firstName: row?.primary_parent_first_name ?? "",
      sendable: Boolean(row) && Boolean(e164) && !knownFamily,
      knownFamily,
      optedOut: false,
      leadPhone: e164,
      hasPhone: Boolean(e164),
    };
  });

  // One template value per blast — greppable, renders as a staff
  // message on each thread, and doubles as the idempotency key.
  const template = `group:${yearId}:${input.blastId}`;

  // Resume support across ALL contact types — skip anyone this
  // exact blast already texted; failed sends were logged "failed"
  // so they retry.
  //
  // Fails CLOSED. A retry after a partial failure is the ordinary
  // case, and on a retry, sending without knowing who was already
  // reached texts every one of them twice. So the log is read
  // straight from Xano (not the cached list), and if it can't be
  // read nothing goes out. An EMPTY log counts as unreadable — this
  // table is never empty in production, so that is a bad read, not
  // a clean slate.
  const prior = await xano.smsMessages.getAllStrict().catch((err) => {
    console.error("[group-send] couldn't read the log:", err);
    return null;
  });
  if (!prior || prior.length === 0) {
    throw new GroupSendError(
      "Couldn't check who this message has already reached, so " +
        "nothing was sent. Try again in a moment.",
      503
    );
  }
  const alreadySent = new Set<string>();
  const alreadySentPhones = new Set<string>();
  for (const m of prior) {
    if (m.template !== template || m.status === "failed") continue;
    alreadySentPhones.add(normPhone(m.to_number));
    // Group texts only carry a student id when they went to that
    // student's own phone — so it's the student's copy, not the
    // parent's (both sit on the family's thread).
    if (m.registration_families_id && m.registration_students_id)
      alreadySent.add(`student-${m.registration_students_id}`);
    else if (m.registration_families_id)
      alreadySent.add(`family-${m.registration_families_id}`);
    if (m.registration_inquiry_id)
      alreadySent.add(`inquiry-${m.registration_inquiry_id}`);
    if (m.registration_summer_camp_id)
      alreadySent.add(`camp-${m.registration_summer_camp_id}`);
    if (m.website_liability_waiver_id)
      alreadySent.add(`visit-${m.website_liability_waiver_id}`);
    if (m.tasco_summer_visit_id)
      alreadySent.add(`tasco-${m.tasco_summer_visit_id}`);
    // Ad-hoc rows carry no FK — resume-match them on the number
    // the blast texted.
    if (
      !m.registration_families_id &&
      !m.registration_inquiry_id &&
      !m.registration_summer_camp_id &&
      !m.website_liability_waiver_id &&
      !m.tasco_summer_visit_id
    ) {
      const key = normPhone(m.to_number);
      if (key.length === 10) alreadySent.add(`adhoc-${Number(key)}`);
    }
  }

  // One parent can sit behind several lead records (two students on the
  // TASCO list, a repeat inquiry) — a lead's number gets this text once.
  const leadPhones = new Set(alreadySentPhones);
  const toSend = targets.filter((t) => {
    if (!t.sendable || alreadySent.has(`${t.ref.type}-${t.ref.id}`)) {
      return false;
    }
    if (!LEAD_TYPES.has(t.ref.type)) return true;
    const phone = normPhone(t.leadPhone);
    if (leadPhones.has(phone)) return false;
    leadPhones.add(phone);
    return true;
  });

  // Bounded concurrency — fast enough for a few hundred contacts
  // without hammering the carrier gateway, which queues on its side.
  const CONCURRENCY = 5;
  let sent = 0;
  let failed = 0;
  for (let i = 0; i < toSend.length; i += CONCURRENCY) {
    const batch = toSend.slice(i, i + CONCURRENCY);
    const results = await Promise.all(
      batch.map((t) =>
        sendSms({
          ...t.send,
          provider,
          template,
          body: personalize(text, t.firstName),
        }).catch(() => ({ ok: false as const }))
      )
    );
    for (const res of results) {
      if (res.ok) sent += 1;
      else failed += 1;
    }
  }

  return {
    matched: targets.length,
    sendable: targets.filter((t) => t.sendable).length,
    sent,
    failed,
    alreadySent: alreadySent.size,
    skippedOptedOut: targets.filter((t) => t.optedOut).length,
    skippedNoPhone: targets.filter((t) => !t.hasPhone).length,
    skippedKnownFamily: targets.filter((t) => t.knownFamily === true).length,
  };
}
