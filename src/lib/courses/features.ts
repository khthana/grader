// Course Features (#122) — the parts of a Course offering that can be switched
// on or off as a whole. The one place the list, the labels and the dependency
// rule are written (ADR 0010 style); the course dialog, the course API and the
// course gate all read it. The Roster is not a Course Feature.

import { getLandingRoute, getSidebarMenu, type MenuItem, type Role } from "@/lib/roles"

export const COURSE_FEATURES = ["syllabus", "materials", "quizzes", "programming", "graded-quiz"] as const
export type CourseFeature = (typeof COURSE_FEATURES)[number]
export type CourseFeatures = Record<CourseFeature, boolean>

export const COURSE_FEATURE_LABELS: Record<CourseFeature, string> = {
  syllabus: "ประมวลรายวิชา",
  materials: "เอกสารการสอน",
  quizzes: "แบบทดสอบ",
  programming: "โจทย์เขียนโปรแกรม",
  "graded-quiz": "แบบทดสอบย่อย",
}

export const ALL_FEATURES_ON: CourseFeatures = {
  syllabus: true,
  materials: true,
  quizzes: true,
  programming: true,
  "graded-quiz": true,
}

export function isCourseFeature(value: unknown): value is CourseFeature {
  return typeof value === "string" && (COURSE_FEATURES as readonly string[]).includes(value)
}

export function isFeatureOn(course: { features: CourseFeatures }, feature: CourseFeature): boolean {
  return course.features[feature]
}

// A course access — or null — narrowed to one Feature: null when the Feature is
// switched off, so a caller's existing "no access → absent" path covers it (#124).
export function featureAccess<A extends { course: { features: CourseFeatures } }>(
  access: A | null,
  feature: CourseFeature
): A | null {
  return access && isFeatureOn(access.course, feature) ? access : null
}

// Stored as the switched-off list, so an empty list (every existing course, and
// any Feature added later) means on. Unknown names are ignored.
export function featuresFromDisabled(disabled: readonly string[] | null | undefined): CourseFeatures {
  const features = { ...ALL_FEATURES_ON }
  for (const name of disabled ?? []) if (isCourseFeature(name)) features[name] = false
  return features
}

export function disabledFeaturesOf(features: CourseFeatures): CourseFeature[] {
  return COURSE_FEATURES.filter((f) => !features[f])
}

// The one dependency between Features: Teaching Materials are arranged by the
// Syllabus's Teaching Plan, so they can be on only while the Syllabus is.
const REQUIRES: Partial<Record<CourseFeature, CourseFeature>> = { materials: "syllabus" }

export function isFeatureAvailable(features: CourseFeatures, feature: CourseFeature): boolean {
  const required = REQUIRES[feature]
  return required === undefined || features[required]
}

export function featureRuleError(features: CourseFeatures): string | undefined {
  const broken = COURSE_FEATURES.find((f) => features[f] && !isFeatureAvailable(features, f))
  return broken
    ? `${COURSE_FEATURE_LABELS[broken]}ต้องเปิด${COURSE_FEATURE_LABELS[REQUIRES[broken]!]}ด้วย`
    : undefined
}

const BAD_SHAPE = "รูปแบบการตั้งค่าไม่ถูกต้อง"

export type ParsedFeatures = { ok: true; features: CourseFeatures } | { ok: false; error: string }

// A request's `features` merged over `base` (all on for a new course, the stored
// setting on edit): absent → base; each sent key must be a boolean; the merged
// setting must satisfy the dependency rule.
export function parseCourseFeatures(value: unknown, base: CourseFeatures): ParsedFeatures {
  if (value === undefined) return { ok: true, features: base }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { ok: false, error: BAD_SHAPE }
  }
  const sent = value as Record<string, unknown>
  const features = { ...base }
  for (const feature of COURSE_FEATURES) {
    if (sent[feature] === undefined) continue
    if (typeof sent[feature] !== "boolean") return { ok: false, error: BAD_SHAPE }
    features[feature] = sent[feature]
  }
  const ruleError = featureRuleError(features)
  return ruleError ? { ok: false, error: ruleError } : { ok: true, features }
}

// The dialog's checkbox: switching a Feature off takes the Features that
// require it with it (Syllabus → Teaching Materials); a Feature can't come on
// while what it requires is off.
export function setFeature(features: CourseFeatures, feature: CourseFeature, on: boolean): CourseFeatures {
  if (on && !isFeatureAvailable(features, feature)) return features
  const next = { ...features, [feature]: on }
  if (!on) for (const f of COURSE_FEATURES) if (REQUIRES[f] === feature) next[f] = false
  return next
}

// The activity-log detail of a change, e.g. "ปิด แบบทดสอบ, เปิด เอกสารการสอน".
export function featureChangeDetail(before: CourseFeatures, after: CourseFeatures): string | null {
  const parts = COURSE_FEATURES.filter((f) => before[f] !== after[f]).map(
    (f) => `${after[f] ? "เปิด" : "ปิด"} ${COURSE_FEATURE_LABELS[f]}`
  )
  return parts.length ? parts.join(", ") : null
}

// Which Feature each course section belongs to (a section = the path segment
// after the course, e.g. `quizzes`). The Roster (`students`) and the menus not
// tied to a course belong to none, so they stay whatever is switched off.
const SECTION_FEATURE = {
  syllabus: "syllabus",
  materials: "materials",
  quizzes: "quizzes",
  "graded-quizzes": "graded-quiz",
  problems: "programming",
  review: "programming",
  gradebook: "programming",
  assignments: "programming",
  scorebook: "programming",
} satisfies Record<string, CourseFeature>
export type CourseSection = keyof typeof SECTION_FEATURE

function sectionFeature(section: string): CourseFeature | undefined {
  return (SECTION_FEATURE as Record<string, CourseFeature>)[section]
}

export function isSectionOn(features: CourseFeatures, section: string): boolean {
  const feature = sectionFeature(section)
  return feature === undefined || features[feature]
}

// The sidebar: the active role's menu minus the active course's switched-off
// Features. No active course → the role's whole menu.
export function courseMenu(role: Role, features: CourseFeatures | null): MenuItem[] {
  const menu = getSidebarMenu(role)
  if (!features) return menu
  return menu.filter((item) => !item.courseScoped || isSectionOn(features, item.href.replace(/^\//, "")))
}

// Where /dashboard sends the active role (#127). A Student with an active
// course lands on the first switched-on item of their menu, in sidebar order
// (Syllabus → Teaching Materials → Assignments → Quizzes → Scorebook); null =
// every Feature is off, so there is nowhere to land. Everyone else — and a
// Student with no active course — keeps the role's landing.
export function landingFor(role: Role, features: CourseFeatures | null): string | null {
  if (role !== "Student" || !features) return getLandingRoute(role)
  return courseMenu(role, features)[0]?.href ?? null
}
