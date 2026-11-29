import { buildCoursePath } from "./slug"
import type { CourseAccess } from "./course-access"
import type { CourseKey } from "./types"
import { isSectionOn } from "./features"

export type LegacyRedirect =
  | { kind: "pick-course" }
  | { kind: "not-found" }
  | { kind: "redirect"; path: string }

// Decide what a legacy shortcut page (/gradebook, /review) does for the active
// course. The right comes from staffing *that* course (getCourseAccess), never
// from global roles (#81): a global TA who is only a student in the active
// course gets a 404 here instead of a redirect into a page that 404s anyway.
// A section whose Course Feature is off in that course 404s too (#124).
export function resolveLegacyRedirect(
  activeCourse: CourseKey | null,
  access: (Pick<CourseAccess, "staff" | "manager"> & { course: Pick<CourseAccess["course"], "features"> }) | null,
  opts: { section: "gradebook" | "review" | "quizzes" | "syllabus" | "materials"; requires: "linked" | "staff" | "manager" }
): LegacyRedirect {
  if (!activeCourse) return { kind: "pick-course" }
  if (!access || (opts.requires !== "linked" && !access[opts.requires])) return { kind: "not-found" }
  if (!isSectionOn(access.course.features, opts.section)) return { kind: "not-found" }
  return { kind: "redirect", path: `${buildCoursePath(activeCourse)}/${opts.section}` }
}
