// Short-answer review (ADR 0014, #142): the one rule for what staff may record
// against a short answer. Ticked rubric items score their sum; staff may give
// other points (0 … the question's points, 2 decimals) only with a reason;
// a comment goes to the Student once results are released. Pure (client-safe)
// — the route checks a review with it, the review form sums with `rubricSum`.
import type { GradedQuestion, GradedQuizContent, RubricItem } from "./import"

export type ShortQuestion = Extract<GradedQuestion, { type: "short" }>

/** The short question `questionId` of a Version, or null (absent, or another type). */
export function findShortQuestion(content: GradedQuizContent, questionId: string): ShortQuestion | null {
  for (const s of content.sections) {
    for (const q of s.questions) if (q.id === questionId && q.type === "short") return q
  }
  return null
}

/** What one review records — `points` is the short answer's score from then on. */
export interface ShortReviewDraft {
  /** Ticked rubric ids, in rubric order. */
  rubricIds: string[]
  points: number
  /** Why `points` differs from the rubric's sum; "" when it doesn't. */
  reason: string
  comment: string
}

export const MAX_COMMENT_CHARS = 2000

const cents = (n: number) => Math.round(n * 100) / 100
const isCents = (n: number) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-9

export function rubricSum(question: { rubric: readonly RubricItem[] }, rubricIds: readonly string[]): number {
  return cents(question.rubric.filter((r) => rubricIds.includes(r.id)).reduce((n, r) => n + r.points, 0))
}

export type ShortReviewResult = { ok: true; review: ShortReviewDraft } | { ok: false; errors: Record<string, string> }

export function parseShortReview(question: ShortQuestion, body: unknown): ShortReviewResult {
  if (!body || typeof body !== "object") return { ok: false, errors: { rubricIds: "ข้อมูลไม่ถูกต้อง" } }
  const b = body as Record<string, unknown>
  const errors: Record<string, string> = {}

  const ids = b.rubricIds
  const known = new Set(question.rubric.map((r) => r.id))
  if (!Array.isArray(ids) || !ids.every((id) => typeof id === "string")) errors.rubricIds = "rubricIds ต้องเป็นรายการ id"
  else if (ids.some((id) => !known.has(id))) errors.rubricIds = "มี rubric ที่ไม่อยู่ในข้อนี้"
  else if (new Set(ids).size !== ids.length) errors.rubricIds = "rubric ซ้ำ"
  const rubricIds = errors.rubricIds ? [] : question.rubric.map((r) => r.id).filter((id) => (ids as string[]).includes(id))
  const sum = rubricSum(question, rubricIds)

  let points = sum
  if (b.points !== undefined && b.points !== null) {
    const p = b.points
    if (typeof p !== "number" || !Number.isFinite(p) || p < 0 || p > question.points || !isCents(p)) {
      errors.points = `คะแนนต้องอยู่ระหว่าง 0 ถึง ${question.points} (ทศนิยมไม่เกิน 2 ตำแหน่ง)`
    } else points = cents(p)
  }

  if (b.reason !== undefined && b.reason !== null && typeof b.reason !== "string") errors.reason = "เหตุผลต้องเป็นข้อความ"
  const reasonText = typeof b.reason === "string" ? b.reason.trim() : ""
  const differs = !errors.points && !errors.rubricIds && points !== sum
  if (differs && reasonText === "" && !errors.reason) errors.reason = `ใส่เหตุผลเมื่อคะแนนไม่เท่ากับผลรวม rubric (${sum})`

  let comment = ""
  if (b.comment !== undefined && b.comment !== null) {
    if (typeof b.comment !== "string") errors.comment = "comment ต้องเป็นข้อความ"
    else if (b.comment.trim().length > MAX_COMMENT_CHARS) errors.comment = `comment ยาวเกิน ${MAX_COMMENT_CHARS} ตัวอักษร`
    else comment = b.comment.trim()
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors }
  return { ok: true, review: { rubricIds, points, reason: differs ? reasonText : "", comment } }
}
