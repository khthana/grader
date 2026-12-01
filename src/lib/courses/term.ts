// The Term (ภาคการศึกษา) of a Course — the one rule for writing it and for
// ordering Courses by it (#152). A Term is written semester first, `2/2569`,
// as the faculty's documents write it; lists put the newest Term first, then
// the code — the repository's course listings sort with `newestTermFirst`, so
// every screen listing Courses inherits it. Pure and client-safe.
import type { CourseKey } from "./types"

/** A Term: semester 1 or 2 of a Buddhist-era academic year (see CONTEXT.md). */
export type Term = Pick<CourseKey, "year" | "semester">

/** `{ year: 2569, semester: 2 }` → `2/2569`. */
export function formatTerm(term: Term): string {
  return `${term.semester}/${term.year}`
}

/** Newest Term first (year, then semester, descending), then code — for `Array.prototype.sort`. */
export function newestTermFirst(a: CourseKey, b: CourseKey): number {
  return b.year - a.year || b.semester - a.semester || a.code.localeCompare(b.code)
}

