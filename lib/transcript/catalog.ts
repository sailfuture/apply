import type { TranscriptCourse } from "./schema";

/**
 * The courses a transcript can list, by grade: the name the school uses for
 * the whole year, the state course it counts as, and its credits. A starting
 * point only. Every field stays editable on the student's transcript, so a
 * year taught under an older equivalent keeps what it was taught as.
 *
 * `toddle` is the class's name in Toddle, without North or South.
 *
 * Names come from the school's own 2026 transcripts; state titles, codes and
 * credits from the curriculum app's credit equivalencies. Two differ from the
 * curriculum app, because the signed transcripts do: Executive Analysis
 * (grade 10) is World History and Advanced Operations (grade 11) is Economics
 * and Government.
 */
export interface CatalogCourse {
  grade: string;
  toddle: string;
  name: string;
  stateTitle: string;
  stateCode: string;
  credits: number;
}

const c = (
  grade: string,
  toddle: string,
  name: string,
  stateTitle: string,
  stateCode: string,
  credits: number
): CatalogCourse => ({ grade, toddle, name, stateTitle, stateCode, credits });

export const COURSE_CATALOG: readonly CatalogCourse[] = [
  c("8", "English I", "English I", "M/J Language Arts 3", "1001070", 0),
  c("8", "Pre-Algebra", "Applied Math I", "M/J Grade 8 Pre-Algebra", "1205070", 0),
  c("8", "Design Lab I", "Design Lab I", "M/J Comprehensive Science 3", "2002100", 0),
  c("8", "Business I", "Business I", "M/J Critical Thinking, Problem Solving, and Learning Strategies", "1700100", 0),
  c("8", "Maritime I", "Maritime I", "M/J Extreme/Alternative Sports - Grade 8", "1508040", 0),
  c("8", "Pathways I", "Personal Discovery", "M/J Personal, Career, and School Development Skills 3", "0500020", 0),
  c("8", "Crew I", "Crew I", "M/J Peer Counseling 2", "1400010", 0),

  c("9", "English II", "English II", "English 1", "1001310", 1),
  c("9", "Algebra I", "Applied Math II", "Algebra 1-A", "1200370", 1),
  c("9", "Design Lab II", "Engineering Principles", "Physical Science", "2003310", 1),
  c("9", "Business II", "Applied Entrepreneurship", "United States History", "2100310", 1),
  c("9", "Maritime II", "Vessel Operations", "Maritime 1/Level 3", "8404110", 1),
  c("9", "Pathways II", "Career Exploration", "Health 1-Life Management Skills", "0800300", 0.5),
  c("9", "Crew II", "Crew II", "Peer Counseling 1", "1400300", 0.5),

  c("10", "English III", "English III", "English 2", "1001340", 1),
  c("10", "Algebra II", "Applied Math III", "Algebra 1-B", "1200380", 1),
  c("10", "Design Lab III", "Prototype Development", "Biology 1", "2000310", 1),
  c("10", "Business III", "Executive Analysis", "World History", "2109310", 1),
  c("10", "Maritime III", "Professional Seamanship", "Maritime 2/Level 3", "8404120", 1),
  c("10", "Pathways III", "Future Pathways", "Psychology 1", "2107300", 0.5),
  c("10", "Crew III", "Crew III", "Peer Counseling 2", "1400310", 0.5),

  c("11", "English IV", "English IV", "English 3", "1001370", 1),
  c("11", "Statistics", "Applied Math IV", "Probability & Statistics Honors", "1210300", 1),
  c("11", "Business IV", "Advanced Operations", "Economics / United States Government", "2102310 / 2106310", 1),
  c("11", "Internship", "Internship", "Executive Internship 1 / 2", "0500300 / 0500310", 2),
  c("11", "Pathways IV", "Academic Planning", "Critical Thinking and Study Skills", "1700370", 0.5),
  c("11", "Crew IV", "Crew IV", "Peer Counseling 3", "1400320", 0.5),

  c("12", "Business V", "Business Capstone & Thesis Development", "Principles of Entrepreneurship / English 4", "8812110 / 1001400", 2),
  c("12", "Externship", "Externship", "Executive Internship 3 / 4", "0500320 / 0500330", 2),
  c("12", "Pathways V", "Personal Life Map", "Career Research and Decision Making", "1700380", 0.5),
  c("12", "Crew V", "Crew V", "Peer Counseling 4", "1400330", 0.5),

  c("", "International Sailing Expedition 1", "International Sailing Expedition", "Personal, Career, and School Development Skills 1", "0500500", 1),
  c("", "International Sailing Expedition 2", "International Sailing Expedition 2", "Personal, Career, and School Development Skills 2", "0500510", 1),
  c("", "International Sailing Expedition 3", "International Sailing Expedition 3", "Personal, Career, and School Development Skills 3", "0500520", 1),
  c("", "International Sailing Expedition 4", "International Sailing Expedition 4", "Personal, Career, and School Development Skills 4", "0500530", 1),
];

/** "Maritime II North" and "maritime ii" are the same course. */
const key = (title: string) =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\b(north|south|east|west)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const BY_TODDLE = new Map(COURSE_CATALOG.map((x) => [key(x.toddle), x]));

export const catalogForToddle = (title: string): CatalogCourse | null =>
  BY_TODDLE.get(key(title)) ?? null;

export const newCourse = (from?: CatalogCourse | null): TranscriptCourse => ({
  name: from?.name ?? "",
  stateTitle: from?.stateTitle ?? "",
  stateCode: from?.stateCode ?? "",
  credits: from?.credits ?? 1,
  terms: [null, null, null, null, null],
});
