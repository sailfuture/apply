/**
 * The school's camps. Every camp's registrations are rows of one Xano
 * table, `registration_summer_camp`, written by the public website
 * (the `sailfuture-academy` repo, `src/lib/camp-registrations.js`).
 * Two columns say which camp a row is for:
 *
 *   - `camp_year` — the calendar year of the camp (2027 = the July
 *     2027 summer camp, and the March 2027 spring break camp).
 *   - `camp` — which camp. The table began as the summer camp's, so a
 *     row that leaves it blank is a summer camp registration; Spring
 *     Break Camp files its rows as "spring-break".
 */

/** The summer camp's key: what a row with no `camp` on it is. */
export const SUMMER_CAMP = "summer";

/** Which camp a registration is for: its `camp`, or the summer camp
 *  when the row doesn't say. */
export function campOf(row: { camp?: unknown }): string {
  const v = typeof row.camp === "string" ? row.camp.trim().toLowerCase() : "";
  return v || SUMMER_CAMP;
}

const CAMP_LABELS: Record<string, string> = {
  [SUMMER_CAMP]: "Summer Camp",
  "spring-break": "Spring Break Camp",
};

/** A camp's name for staff: "Summer Camp", "Spring Break Camp". A key
 *  this app doesn't know yet is title-cased ("fall-break" reads as
 *  "Fall Break Camp") so a new camp on the website still shows up
 *  under a sensible name. */
export function campLabel(camp: string): string {
  const known = CAMP_LABELS[camp];
  if (known) return known;
  const words = camp
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1));
  if (words.length === 0) return CAMP_LABELS[SUMMER_CAMP];
  return /camp$/i.test(camp) ? words.join(" ") : `${words.join(" ")} Camp`;
}

/** A camp's name for a file name: "summer-camp", "spring-break-camp". */
export function campSlug(camp: string): string {
  return campLabel(camp).toLowerCase().replace(/[^a-z0-9]+/g, "-");
}
