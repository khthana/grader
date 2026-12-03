// The Graded Quiz Category Score (#146) — one number per Student over every
// released Graded Quiz of the Course, and the Course's setting for it. The one
// rule (ADR 0010 style); the Gradebook, its export and the Scorebook all ask it.
// Pure and client-safe.

export interface CategorySettings {
  /** The total the category is scaled to, e.g. 10. */
  scaleTo: number
  /** How many of the lowest percentages are dropped. */
  dropLowest: number
}

export const DEFAULT_CATEGORY: CategorySettings = { scaleTo: 10, dropLowest: 0 }

export const MAX_SCALE_TO = 1000
export const MAX_DROP_LOWEST = 20

/** One released Graded Quiz for one Student: `earned` null = no counted, graded attempt (0%). */
export interface CategoryQuiz {
  earned: number | null
  max: number
}

const round2 = (n: number) => Math.round(n * 100) / 100

/**
 * Each Quiz as a percentage (no counted attempt = 0%), the `dropLowest` lowest
 * dropped — of equal percentages the one with more full marks first, the
 * kinder choice — then `scaleTo × Σ earned / Σ max` of the rest, to 2 decimals.
 * Nothing left (or full marks of 0) → 0. Pass released Quizzes only.
 */
export function categoryScore(quizzes: readonly CategoryQuiz[], settings: CategorySettings): number {
  const kept = quizzes
    .map((q) => ({ earned: q.earned ?? 0, max: q.max }))
    .sort((a, b) => percent(a) - percent(b) || b.max - a.max)
    .slice(settings.dropLowest)
  const max = kept.reduce((n, q) => n + q.max, 0)
  if (max <= 0) return 0
  return round2((settings.scaleTo * kept.reduce((n, q) => n + q.earned, 0)) / max)
}

function percent(q: { earned: number; max: number }): number {
  return q.max > 0 ? q.earned / q.max : 0
}

export type ParsedCategory = { ok: true; settings: CategorySettings } | { ok: false; error: string }

/** The setting as staff read it, e.g. "คะแนนหมวด (/10 ตัด 1 ครั้ง)" — Gradebook, Scorebook and export. */
export function categoryHeader(settings: CategorySettings): string {
  return `คะแนนหมวด (/${settings.scaleTo} ตัด ${settings.dropLowest} ครั้ง)`
}

const SCALE_ERROR = `คะแนนเต็มของหมวดต้องมากกว่า 0 ไม่เกิน ${MAX_SCALE_TO} และมีทศนิยมไม่เกิน 2 ตำแหน่ง`
const DROP_ERROR = `จำนวนครั้งที่ตัดต้องเป็นจำนวนเต็ม 0–${MAX_DROP_LOWEST}`

export function isScaleTo(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value > 0 &&
    value <= MAX_SCALE_TO &&
    Math.abs(value * 100 - Math.round(value * 100)) < 1e-6
  )
}

export function isDropLowest(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 0 && (value as number) <= MAX_DROP_LOWEST
}

/**
 * A request's `gradedQuizCategory` merged over `base` (the default for a new
 * course, the stored setting on edit): absent → base; each sent field checked.
 */
export function parseCategorySettings(value: unknown, base: CategorySettings): ParsedCategory {
  if (value === undefined) return { ok: true, settings: base }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { ok: false, error: "รูปแบบการตั้งค่าคะแนนหมวดไม่ถูกต้อง" }
  }
  const sent = value as Record<string, unknown>
  const settings = { ...base }
  if (sent.scaleTo !== undefined) {
    if (!isScaleTo(sent.scaleTo)) return { ok: false, error: SCALE_ERROR }
    settings.scaleTo = sent.scaleTo
  }
  if (sent.dropLowest !== undefined) {
    if (!isDropLowest(sent.dropLowest)) return { ok: false, error: DROP_ERROR }
    settings.dropLowest = sent.dropLowest
  }
  return { ok: true, settings }
}

/**
 * The activity-log detail of a change, e.g. "คะแนนหมวด Quiz 10 ตัด 0 → 10 ตัด 1";
 * `name` tells the Lab one apart (#163 — "คะแนนหมวด Lab …").
 */
export function categoryChangeDetail(
  before: CategorySettings,
  after: CategorySettings,
  name = "คะแนนหมวด Quiz"
): string | null {
  if (before.scaleTo === after.scaleTo && before.dropLowest === after.dropLowest) return null
  const text = (s: CategorySettings) => `${s.scaleTo} ตัด ${s.dropLowest}`
  return `${name} ${text(before)} → ${text(after)}`
}
