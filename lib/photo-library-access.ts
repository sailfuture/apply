import { createHash } from "node:crypto";
import type { XanoStudent } from "@/lib/xano";

/**
 * Who may sign in to the photo library (library.sailfutureacademy.org,
 * repo sfa-image-library) as a student: a student with the Photo
 * library switch on (School Account card on the enrolled detail page),
 * a school email, and not unenrolled. Staff are not decided here; the
 * library lets every staff account in.
 *
 * The library gets the SHA-256 of each address in lower case, the same
 * hash it already keeps for Toddle's addresses (`accountHash` in its
 * web/lib/roles.ts), so no address leaves Apply.
 */
export const photoLibraryHash = (email: string) =>
  createHash("sha256").update(email.trim().toLowerCase()).digest("hex");

/** The hashed school addresses of the students the library lets in. */
export function photoLibraryStudents(students: XanoStudent[]): string[] {
  const hashes = new Set<string>();
  for (const student of students) {
    const email = (student.school_email ?? "").trim();
    if (student.photo_library_access === true && !student.isArchived && email) {
      hashes.add(photoLibraryHash(email));
    }
  }
  return [...hashes].sort();
}
