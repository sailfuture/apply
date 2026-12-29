import type { SmsProvider } from "@/lib/app-settings";
import type { XanoInquiry, XanoTascoSummerVisit } from "@/lib/xano";

/**
 * Rules for who a recruitment group text may reach beyond the active
 * pipeline, and which number it goes out from. Pure, so the audience
 * route, the composer and the send engine can't drift.
 */

/** "Not interested" reasons that mean the family went quiet or asked
 *  for later — not that they said no. Matches the reasons staff pick
 *  in the lead sheet. */
const QUIET_REASONS = ["stopped responding", "timing"];

/**
 * A past inquiry worth one more invitation: it was closed because the
 * family stopped responding or the timing was off, they said yes to
 * texts, and they never applied. Anyone who chose another school,
 * asked to be left alone or was closed for any other reason stays out.
 */
export function isQuietPastInquiry(
  i: Pick<
    XanoInquiry,
    "status" | "status_reason" | "messaging_opt_in" | "converted_at" | "registration_families_id"
  >
): boolean {
  if (i.status !== "not_interested") return false;
  if (i.messaging_opt_in !== true) return false;
  if (i.converted_at || Number(i.registration_families_id) > 0) return false;
  const reason = (i.status_reason ?? "").trim().toLowerCase();
  return QUIET_REASONS.some((r) => reason.startsWith(r));
}

/** Group texts go only to TASCO parents who ticked "send me updates"
 *  on the visit form and haven't said no since. (A one-to-one text
 *  from staff can still reach the others.) */
export function tascoAllowsGroupTexts(
  t: Pick<XanoTascoSummerVisit, "marketing_opt_in" | "status">
): boolean {
  return t.marketing_opt_in === true && t.status !== "not_interested";
}

/** The composer's "Send from" choice, or null for the portal's own
 *  setting. Anything unrecognized is null. */
export function parseSender(raw: unknown): SmsProvider | null {
  return raw === "twilio" || raw === "quo" ? raw : null;
}

/** A scheduled text keeps its chosen number beside its scope
 *  ("recruitment|twilio") — `sms_scheduled_sends` has no column for it. */
const SENDER_SEPARATOR = "|";
export function scopeWithSender(scope: string, sender: SmsProvider | null): string {
  const base = scope.split(SENDER_SEPARATOR)[0].slice(0, 12);
  return sender ? `${base}${SENDER_SEPARATOR}${sender}` : base;
}
export function senderFromScope(scope: string | null | undefined): SmsProvider | null {
  return parseSender((scope ?? "").split(SENDER_SEPARATOR)[1]);
}
