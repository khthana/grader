// Score override (ADR 0014, #144): staff — managers only — may give an
// automatically scored question (mcq / trace / fill) other points for one
// Student, always with a reason, e.g. an answer that is right but the
// machine didn't accept. It stands over the automatic score and survives a
// regrade (`scoring.ts#effectivePoints`). A short answer is scored by its
// review instead (`rubric.ts`). Pure, client-safe.
import type { GradedQuestion, GradedQuizContent } from "./import"
import { staffPoints, staffPointsError } from "./scoring"

export type AutoQuestion = Exclude<GradedQuestion, { type: "short" }>

export const MAX_OVERRIDE_REASON_CHARS = 500

/** The automatically scored question `questionId` of a Version, or null (absent, or short). */
export function findAutoQuestion(content: GradedQuizContent, questionId: string): AutoQuestion | null {
  for (const s of content.sections) {
    for (const q of s.questions) if (q.id === questionId && q.type !== "short") return q
  }
  return null
}

export interface ScoreOverrideDraft {
  points: number
  reason: string
}

export type ScoreOverrideResult =
  | { ok: true; override: ScoreOverrideDraft | null }
  | { ok: false; errors: Record<string, string> }

/** `{ points, reason }` sets an override; `{ points: null }` clears it (the automatic score stands again). */
export function parseScoreOverride(question: Pick<AutoQuestion, "points">, body: unknown): ScoreOverrideResult {
  if (!body || typeof body !== "object") return { ok: false, errors: { points: "ข้อมูลไม่ถูกต้อง" } }
  const b = body as Record<string, unknown>
  if (b.points === null) return { ok: true, override: null }

  const errors: Record<string, string> = {}
  const points = staffPoints(b.points, question.points)
  if (points === null) errors.points = staffPointsError(question.points)
  const reason = typeof b.reason === "string" ? b.reason.trim() : ""
  if (reason === "") errors.reason = "ใส่เหตุผลที่แก้คะแนน"
  else if (reason.length > MAX_OVERRIDE_REASON_CHARS) errors.reason = `เหตุผลยาวได้ไม่เกิน ${MAX_OVERRIDE_REASON_CHARS} ตัวอักษร`
  if (points === null || Object.keys(errors).length > 0) return { ok: false, errors }
  return { ok: true, override: { points, reason } }
}
