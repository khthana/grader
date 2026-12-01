import { MATERIAL_KINDS, materialKindLabel } from "./materials/kinds"
import { buildCoursePath, parseCourseSlug } from "./courses/slug"
import type { CourseKey } from "./courses/types"

export interface Crumb {
  label: string
  /** null = shown as text: the path has no page (#154). */
  href: string | null
}

const HOME: Crumb = { label: "หน้าหลัก", href: "/dashboard" }

// Path segment → Thai label. "dashboard" is represented by the home crumb.
const SEGMENT_LABELS: Record<string, string> = {
  users: "จัดการผู้ใช้",
  logs: "บันทึกกิจกรรม",
  students: "รายชื่อนักศึกษา",
  quizzes: "แบบทดสอบ",
  "graded-quizzes": "แบบทดสอบย่อย",
  grading: "ตรวจข้อตอบสั้น",
  report: "รายงาน",
  syllabus: "ประมวลรายวิชา",
  materials: "เอกสารการสอน",
  // A Teaching Material page ends in its Kind (…/materials/3/slides).
  ...Object.fromEntries(MATERIAL_KINDS.map((kind) => [kind, materialKindLabel(kind)])),
  problems: "โจทย์ปัญหา",
  review: "ตรวจงาน",
  gradebook: "สมุดคะแนน",
  assignments: "งานที่ได้มอบหมาย",
}

function labelFor(segment: string): string {
  if (SEGMENT_LABELS[segment]) return SEGMENT_LABELS[segment]
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

// Every page under a Course (`/courses/code/year/semester/…`), as a path
// relative to it — `[x]` matches any one segment. A crumb links only to one of
// these; a test keeps the list equal to the app's page files (#154).
export const COURSE_PAGES = [
  "assignments",
  "gradebook",
  "graded-quizzes",
  "graded-quizzes/new",
  "graded-quizzes/[gid]",
  "graded-quizzes/[gid]/grading",
  "graded-quizzes/[gid]/projector",
  "graded-quizzes/[gid]/report",
  "graded-quizzes/[gid]/students",
  "graded-quizzes/[gid]/students/[userId]",
  "materials",
  "materials/[week]/[kind]",
  "problems",
  "problems/new",
  "problems/[week]/[no]",
  "problems/[week]/[no]/edit",
  "problems/[week]/[no]/submissions",
  "quizzes",
  "quizzes/new",
  "quizzes/[qid]",
  "quizzes/[qid]/[round]",
  "review",
  "scorebook",
  "students",
  "syllabus",
] as const

const COURSE_PAGE_PATTERNS = COURSE_PAGES.map((page) => page.split("/"))

function isCoursePage(segments: string[]): boolean {
  return COURSE_PAGE_PATTERNS.some(
    (pattern) =>
      pattern.length === segments.length &&
      pattern.every((part, i) => part.startsWith("[") || part === segments[i])
  )
}

// A course path's crumbs: one for the course code (never its year or semester —
// they change every Term), linking to `courseHome` (null = text), then one per
// segment after it, linked only where that path has a page (#154).
function courseCrumbs(course: CourseKey, rest: string[], courseHome: string | null): Crumb[] {
  const base = buildCoursePath(course)
  const crumbs: Crumb[] = [{ label: labelFor(course.code), href: courseHome }]
  rest.forEach((segment, i) => {
    const inCourse = rest.slice(0, i + 1)
    crumbs.push({
      label: labelFor(segment),
      href: isCoursePage(inCourse) ? `${base}/${inCourse.join("/")}` : null,
    })
  })
  return crumbs
}

export function deriveBreadcrumbs(
  pathname: string,
  { courseHome = null }: { courseHome?: string | null } = {}
): Crumb[] {
  const segments = pathname.split("/").filter(Boolean)
  const [first, code, year, semester, ...rest] = segments
  const course = first === "courses" && semester !== undefined ? parseCourseSlug(code, year, semester) : null
  if (course) return [HOME, ...courseCrumbs(course, rest, courseHome)]

  const crumbs: Crumb[] = [HOME]
  let href = ""
  for (const segment of segments) {
    href += `/${segment}`
    if (segment === "dashboard") continue // already the home crumb
    crumbs.push({ label: labelFor(segment), href })
  }

  return crumbs
}
