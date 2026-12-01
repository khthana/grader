// The Term (ภาคการศึกษา) of a Course — the one rule for writing it and for
// ordering Courses by it (#152), for which semesters exist (#153) and for
// Earlier Term / ภาคเก่า (#155). A Term is written semester first, `2/2569`,
// as the faculty's documents write it; lists put the newest Term first, then
// the code — the repository's course listings sort with `newestTermFirst`, so
// every screen listing Courses inherits it. Pure and client-safe.
import type { CourseKey } from "./types"

/** A Term: semester 1 or 2 of a Buddhist-era academic year (see CONTEXT.md). */
export type Term = Pick<CourseKey, "year" | "semester">

/** The semesters a Term may have — there is no semester 3 (#153). */
export const SEMESTERS = [1, 2] as const

/** The semesters a course form offers: 1 and 2, plus a stored Course's own
 *  older semester (e.g. 3) so its disabled select still shows it. */
export function semesterOptions(stored?: number): number[] {
  return stored === undefined || isSemester(stored) ? [...SEMESTERS] : [...SEMESTERS, stored]
}

export function isSemester(value: number): boolean {
  return (SEMESTERS as readonly number[]).includes(value)
}

/** The Term after this one — what "ทำซ้ำไปภาคใหม่" suggests. A stored semester-3 Course is followed by semester 1. */
export function nextTerm(term: Term): Term {
  return term.semester === 1 ? { year: term.year, semester: 2 } : { year: term.year + 1, semester: 1 }
}

/** `{ year: 2569, semester: 2 }` → `2/2569`. */
export function formatTerm(term: Term): string {
  return `${term.semester}/${term.year}`
}

/** > 0 when Term `a` is after Term `b`, < 0 before, 0 the same Term. */
function compareTerms(a: Term, b: Term): number {
  return a.year - b.year || a.semester - b.semester
}

/** Newest Term first (year, then semester, descending), then code — for `Array.prototype.sort`. */
export function newestTermFirst(a: CourseKey, b: CourseKey): number {
  return compareTerms(b, a) || a.code.localeCompare(b.code)
}

/**
 * An Earlier Term (ภาคเก่า) for this viewer: another Course they can reach
 * (`reachable` — e.g. the course switcher's list) has the same code in a later
 * Term. Judged per viewer — there is no system-wide "current Term".
 */
export function isEarlierTerm(course: CourseKey, reachable: readonly CourseKey[]): boolean {
  return reachable.some((other) => other.code === course.code && compareTerms(other, course) > 0)
}

