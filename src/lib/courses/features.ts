// Course Features (#122) — the parts of a Course offering that can be switched
// on or off as a whole. The one place the list, the labels and the dependency
// rule are written (ADR 0010 style); the course dialog, the course API and the
// course gate all read it. The Roster is not a Course Feature.

import { languageLabels, supportsLabRunner } from "@/lib/languages"
import { getLandingRoute, getSidebarMenu, type MenuItem, type Role } from "@/lib/roles"
import { buildCoursePath } from "./slug"
import type { CourseKey } from "./types"

export const COURSE_FEATURES = ["syllabus", "materials", "quizzes", "programming", "graded-quiz", "lab", "usecase-game"] as const
export type CourseFeature = (typeof COURSE_FEATURES)[number]
export type CourseFeatures = Record<CourseFeature, boolean>

export const COURSE_FEATURE_LABELS: Record<CourseFeature, string> = {
  syllabus: "ประมวลรายวิชา",
  materials: "เอกสารการสอน",
  quizzes: "Pre/Post-test",
  programming: "โจทย์เขียนโปรแกรม",
  "graded-quiz": "Quiz",
  lab: "Lab",
  // The Use Case Game (#12), opened from a link in a worksheet; its checks come back to the course.
  "usecase-game": "เกม Use Case",
}

export const ALL_FEATURES_ON: CourseFeatures = {
  syllabus: true,
  materials: true,
  quizzes: true,
  programming: true,
  "graded-quiz": true,
  lab: true,
  "usecase-game": true,
}

export function isCourseFeature(value: unknown): value is CourseFeature {
  return typeof value === "string" && (COURSE_FEATURES as readonly string[]).includes(value)
}

// What a page or route needs switched on: one Feature, or a list of which any
// one will do (the Gradebook and Scorebook — #146).
export type FeatureGate = CourseFeature | readonly CourseFeature[]

// The Gradebook and Scorebook hold a section per Feature that has scores, so
// they exist while any of them is on; each shows only the sections switched on
// (Programming, Graded Quizzes #146, Labs #163).
export const SCORES_FEATURES = ["programming", "graded-quiz", "lab"] as const satisfies readonly CourseFeature[]

export function isFeatureOn(course: { features: CourseFeatures }, gate: FeatureGate): boolean {
  return typeof gate === "string" ? course.features[gate] : gate.some((f) => course.features[f])
}

// A course access — or null — narrowed to a Feature gate: null when it is
// switched off, so a caller's existing "no access → absent" path covers it (#124).
export function featureAccess<A extends { course: { features: CourseFeatures } }>(
  access: A | null,
  feature: FeatureGate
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

// Features only some course languages can have: a Lab is checked by the Runner,
// which has the Verifier's toolchain (#160 — languages.ts is the one rule).
const LANGUAGE_RULE: Partial<Record<CourseFeature, (language: string) => boolean>> = { lab: supportsLabRunner }

export function isFeatureInLanguage(feature: CourseFeature, language: string): boolean {
  const rule = LANGUAGE_RULE[feature]
  return rule === undefined || rule(language)
}

/** The dialog's note under a Feature only some languages can have, or null. */
export function languageNote(feature: CourseFeature): string | null {
  const rule = LANGUAGE_RULE[feature]
  return rule ? `เปิดได้เฉพาะรายวิชาภาษา ${languageLabels(rule)}` : null
}

// A setting as it is in a course of this language: a Feature the language
// cannot have is off whatever is stored.
export function featuresForLanguage(features: CourseFeatures, language: string): CourseFeatures {
  const next = { ...features }
  for (const f of COURSE_FEATURES) if (!isFeatureInLanguage(f, language)) next[f] = false
  return next
}

export function isFeatureAvailable(features: CourseFeatures, feature: CourseFeature, language: string): boolean {
  const required = REQUIRES[feature]
  return (required === undefined || features[required]) && isFeatureInLanguage(feature, language)
}

export function featureRuleError(features: CourseFeatures, language: string): string | undefined {
  const broken = COURSE_FEATURES.find((f) => features[f] && !isFeatureAvailable(features, f, language))
  if (!broken) return undefined
  if (!isFeatureInLanguage(broken, language)) return `${COURSE_FEATURE_LABELS[broken]} ${languageNote(broken)}`
  return `${COURSE_FEATURE_LABELS[broken]}ต้องเปิด${COURSE_FEATURE_LABELS[REQUIRES[broken]!]}ด้วย`
}

const BAD_SHAPE = "รูปแบบการตั้งค่าไม่ถูกต้อง"

export type ParsedFeatures = { ok: true; features: CourseFeatures } | { ok: false; error: string }

// A request's `features` merged over `base` (all on for a new course, the stored
// setting on edit) in a course of `language`: absent → base, minus what the
// language cannot have; each sent key must be a boolean; the merged setting must
// satisfy the dependency rule — a Feature sent on that the language cannot
// have is an error.
export function parseCourseFeatures(value: unknown, base: CourseFeatures, language: string): ParsedFeatures {
  base = featuresForLanguage(base, language)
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
  const ruleError = featureRuleError(features, language)
  return ruleError ? { ok: false, error: ruleError } : { ok: true, features }
}

// The dialog's checkbox: switching a Feature off takes the Features that
// require it with it (Syllabus → Teaching Materials); a Feature can't come on
// while what it requires is off, or in a language that cannot have it.
export function setFeature(
  features: CourseFeatures,
  feature: CourseFeature,
  on: boolean,
  language: string
): CourseFeatures {
  if (on && !isFeatureAvailable(features, feature, language)) return features
  const next = { ...features, [feature]: on }
  if (!on) for (const f of COURSE_FEATURES) if (REQUIRES[f] === feature) next[f] = false
  return next
}

// The activity-log detail of a change, e.g. "ปิด Pre/Post-test, เปิด เอกสารการสอน".
export function featureChangeDetail(before: CourseFeatures, after: CourseFeatures): string | null {
  const parts = COURSE_FEATURES.filter((f) => before[f] !== after[f]).map(
    (f) => `${after[f] ? "เปิด" : "ปิด"} ${COURSE_FEATURE_LABELS[f]}`
  )
  return parts.length ? parts.join(", ") : null
}

// Which Feature each course section belongs to (a section = the path segment
// after the course, e.g. `pre-post-tests`). The Roster (`students`) and the menus not
// tied to a course belong to none, so they stay whatever is switched off. The
// Gradebook and Scorebook are on while any Feature with scores is (#146).
const SECTION_FEATURE = {
  syllabus: "syllabus",
  materials: "materials",
  "pre-post-tests": "quizzes",
  "graded-quizzes": "graded-quiz",
  labs: "lab",
  problems: "programming",
  review: "programming",
  gradebook: SCORES_FEATURES,
  assignments: "programming",
  scorebook: SCORES_FEATURES,
  "usecase-game": "usecase-game",
  "usecase-report": "usecase-game",
} satisfies Record<string, FeatureGate>
export type CourseSection = keyof typeof SECTION_FEATURE

function sectionGate(section: string): FeatureGate | undefined {
  return (SECTION_FEATURE as Record<string, FeatureGate>)[section]
}

export function isSectionOn(features: CourseFeatures, section: string): boolean {
  const gate = sectionGate(section)
  return gate === undefined || isFeatureOn({ features }, gate)
}

// The sidebar: the active role's menu minus the active course's switched-off
// Features. No active course → the role's whole menu.
export function courseMenu(role: Role, features: CourseFeatures | null): MenuItem[] {
  const menu = getSidebarMenu(role)
  if (!features) return menu
  return menu.filter((item) => !item.courseScoped || isSectionOn(features, item.href.replace(/^\//, "")))
}

// The top of a Course for the active role — where the breadcrumb's course-code
// crumb leads (#154): the first course page of the role's menu that is switched
// on there (normally the Syllabus), never จัดการผู้ใช้ / รายวิชา. A section
// path ("/syllabus"), or null when the role has no course page on.
export function courseHomeSection(role: Role, features: CourseFeatures): string | null {
  return courseMenu(role, features).find((item) => item.courseScoped)?.href ?? null
}

// courseHomeSection as a full path into that Course, e.g.
// "/courses/01076021/2569/2/syllabus"; null as above.
export function courseHomePath(role: Role, course: CourseKey & { features: CourseFeatures }): string | null {
  const section = courseHomeSection(role, course.features)
  return section && `${buildCoursePath(course)}${section}`
}

// Where /dashboard sends the active role (#127). A Student with an active
// course lands on the first switched-on item of their menu, in sidebar order
// (Syllabus → Teaching Materials → Assignments → Quizzes → Graded Quizzes →
// Labs → Scorebook — the Scorebook is on with Programming, Graded Quizzes or Labs); null =
// every Feature is off, so there is nowhere to land. Everyone else — and a
// Student with no active course — keeps the role's landing.
export function landingFor(role: Role, features: CourseFeatures | null): string | null {
  if (role !== "Student" || !features) return getLandingRoute(role)
  return courseHomeSection(role, features)
}
