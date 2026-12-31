import type {
  XanoFamilyAllDetails,
  XanoFamilyApplicationProgress,
  XanoStudentRegistrationProgress,
} from "@/lib/xano";
import { normPhone } from "@/lib/sms/contacts";

/**
 * Which leads are really families we already have: enrolled now, applied
 * for any year, or withdrawn. A recruitment group text must not reach
 * them through an old inquiry, camp, waiver or TASCO record.
 *
 * The audience route's own phone check only covers families in the year
 * the page is on, and drops withdrawn ones before it notes their number,
 * so this looks at every year. Pure, and shared by the audience route
 * and the send engine so the two can't drift.
 */

/** The fields every lead table shares, with phone and email passed in
 *  under one name (each table spells them differently). */
export interface LeadIdentity {
  phone: string | number | null | undefined;
  email: string | null | undefined;
  status?: string | null;
  converted_at?: number | null;
  registration_families_id?: number | null;
}

export interface KnownFamilies {
  phones: Set<string>;
  emails: Set<string>;
}

/** Staff type these when a parent gives no email. */
const PLACEHOLDER_EMAIL = /^(none|noemail|no|na|n\/a|test)@/;

function normEmail(raw: string | null | undefined): string {
  const email = (raw ?? "").trim().toLowerCase();
  return email.includes("@") && !PLACEHOLDER_EMAIL.test(email) ? email : "";
}

/**
 * Phones and emails of every parent whose family sent in an application,
 * was accepted or was confirmed, in ANY year. Archived rows count: that
 * is what a withdrawn family looks like. A family that only opened an
 * application and never sent it in doesn't count, so an invitation can
 * still reach them.
 */
export function buildKnownFamilies(input: {
  families: Pick<XanoFamilyAllDetails, "id" | "registration_parents_id">[];
  /** Every year's rows. */
  fap: Pick<
    XanoFamilyApplicationProgress,
    "registration_families_id" | "isSubmitted" | "isAccepted"
  >[];
  srp: Pick<
    XanoStudentRegistrationProgress,
    "registration_families_id" | "isRegistrationConfirmed"
  >[];
}): KnownFamilies {
  const ids = new Set<number>();
  for (const p of input.fap) {
    if (p.isSubmitted === true || p.isAccepted === true) {
      ids.add(Number(p.registration_families_id));
    }
  }
  for (const r of input.srp) {
    if (r.isRegistrationConfirmed === true) {
      ids.add(Number(r.registration_families_id));
    }
  }
  const phones = new Set<string>();
  const emails = new Set<string>();
  for (const fam of input.families) {
    if (!ids.has(fam.id)) continue;
    for (const parent of fam.registration_parents_id) {
      const phone = normPhone(parent.phone);
      if (phone.length === 10) phones.add(phone);
      const email = normEmail(parent.email);
      if (email) emails.add(email);
    }
  }
  return { phones, emails };
}

/** True when the lead is a family we already have: its own record says
 *  so (linked to a family, or converted), or its phone or email is a
 *  known parent's. Archived leads count too: staff parked those as a
 *  duplicate, a test or junk, so nothing should go to them either. */
export function isKnownFamilyLead(lead: LeadIdentity, known: KnownFamilies): boolean {
  if (Number(lead.registration_families_id) > 0 || lead.converted_at) return true;
  if (lead.status === "converted" || lead.status === "archived") return true;
  const phone = normPhone(lead.phone);
  if (phone.length === 10 && known.phones.has(phone)) return true;
  const email = normEmail(lead.email);
  return email !== "" && known.emails.has(email);
}
