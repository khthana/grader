import { MATERIAL_KINDS, materialKindLabel } from "./materials/kinds"
import { buildCoursePath, parseCourseSlug } from "./courses/slug"
import type { CourseKey } from "./courses/types"
import { QUIZ_ROUND_LABEL, isQuizRound } from "./quizzes/round-window"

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
  "pre-post-tests": "Pre/Post-test",
  quizzes: "Pre/Post-test", // the old shortcut (/quizzes), still served
  "graded-quizzes": "Quiz",
  labs: "Lab",
  "usecase-report": "เกม Use Case",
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
  scorebook: "สมุดคะแนน",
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
  "labs",
  "labs/new",
  "labs/teams", // before "labs/[lid]", which it would also match
  "labs/[lid]",
  "labs/[lid]/review",
  "labs/[lid]/review/[userId]",
  "materials",
  "materials/[week]/[kind]",
  "pre-post-tests",
  "pre-post-tests/new",
  "pre-post-tests/[qid]",
  "pre-post-tests/[qid]/[round]",
  "problems",
  "problems/new",
  "problems/[week]/[no]",
  "problems/[week]/[no]/edit",
  "problems/[week]/[no]/submissions",
  "review",
  "scorebook",
  "students",
  "syllabus",
  "usecase-report",
] as const

const COURSE_PAGE_PATTERNS = COURSE_PAGES.map((page) => page.split("/"))

/** The COURSE_PAGES pattern a course path is, split — undefined when it has no page. */
function coursePagePattern(segments: string[]): readonly string[] | undefined {
  return COURSE_PAGE_PATTERNS.find(
    (pattern) =>
      pattern.length === segments.length &&
      pattern.every((part, i) => part.startsWith("[") || part === segments[i])
  )
}

// Labels inside a Course, by the part of the page pattern a segment fills — no
// DB read (#156). A placeholder not named here is an id (a Quiz, a Graded
// Quiz, a user) and shows as it is; `[kind]` reads via SEGMENT_LABELS.
const PLACEHOLDER_LABELS: Record<string, (segment: string) => string> = {
  "[week]": (week) => `สัปดาห์ ${week}`,
  "[no]": (no) => `ข้อ ${no}`,
  "[round]": (round) => (isQuizRound(round) ? QUIZ_ROUND_LABEL[round] : round),
}

// Fixed segments named only inside a Course.
const COURSE_SEGMENT_LABELS: Record<string, string> = {
  edit: "แก้ไข",
  submissions: "การส่งงาน",
  projector: "หน้าฉายรหัส",
  teams: "ทีม",
}

// A section's `new` page, named for what it makes.
const NEW_PAGE_LABELS: Record<string, string> = {
  problems: "สร้างโจทย์",
  "pre-post-tests": "นำเข้า Pre/Post-test",
  "graded-quizzes": "นำเข้า Quiz",
  labs: "อัปโหลด Lab Pack",
}

/**
 * Names a page passes for its id crumbs (#151), keyed by placeholder —
 * `{ "[gid]": quiz.title, "[userId]": fullName(student) }`. They come from the
 * page's own data, already past its access check; the breadcrumb reads no DB.
 */
export type CrumbNames = Record<string, string>

function courseSegmentLabel(section: string, segment: string, part: string | undefined, names: CrumbNames): string {
  if (part && PLACEHOLDER_LABELS[part]) return PLACEHOLDER_LABELS[part](segment)
  if (part && names[part]) return names[part]
  if (part === "new" && NEW_PAGE_LABELS[section]) return NEW_PAGE_LABELS[section]
  return COURSE_SEGMENT_LABELS[segment] ?? labelFor(segment)
}

// A course path's crumbs: one for the course code (never its year or semester —
// they change every Term), linking to `courseHome` (null = text), then one per
// segment after it, labelled by the page it is on (#156) and linked only where
// its own path has a page (#154).
function courseCrumbs(course: CourseKey, rest: string[], courseHome: string | null, names: CrumbNames): Crumb[] {
  const base = buildCoursePath(course)
  const page = coursePagePattern(rest)
  const crumbs: Crumb[] = [{ label: labelFor(course.code), href: courseHome }]
  rest.forEach((segment, i) => {
    const inCourse = rest.slice(0, i + 1)
    crumbs.push({
      label: courseSegmentLabel(rest[0], segment, page?.[i], names),
      href: coursePagePattern(inCourse) ? `${base}/${inCourse.join("/")}` : null,
    })
  })
  return crumbs
}

export function deriveBreadcrumbs(
  pathname: string,
  { courseHome = null, names = {} }: { courseHome?: string | null; names?: CrumbNames } = {}
): Crumb[] {
  const segments = pathname.split("/").filter(Boolean)
  const [first, code, year, semester, ...rest] = segments
  const course = first === "courses" && semester !== undefined ? parseCourseSlug(code, year, semester) : null
  if (course) return [HOME, ...courseCrumbs(course, rest, courseHome, names)]

  const crumbs: Crumb[] = [HOME]
  let href = ""
  for (const segment of segments) {
    href += `/${segment}`
    if (segment === "dashboard") continue // already the home crumb
    crumbs.push({ label: labelFor(segment), href })
  }

  return crumbs
}
