// Thai labels staff read for a Graded Quiz (#145): question types and why an
// attempt was submitted, and the "still waiting for review" wording of the
// Gradebook / Scorebook (#148). Client-safe — the one list each, for pages and export.
import type { GradedQuestionType } from "./import"
import type { SubmitReason } from "./sitting"

export const QUESTION_TYPE_LABELS: Record<GradedQuestionType, string> = {
  mcq: "ปรนัย",
  trace: "เขียนผลลัพธ์",
  fill: "เติมคำ",
  short: "ตอบสั้น",
}

export const SUBMIT_REASON_LABELS: Record<SubmitReason, string> = {
  user: "ส่งเอง",
  timeout: "หมดเวลา",
  instructor: "ผู้สอนส่ง",
}

/** Short answers of one Quiz still waiting for review (counted 0 meanwhile) — #148. */
export const pendingLabel = (count: number) => `รอตรวจ ${count} ข้อ`

/** A Category Score with short answers still waiting for review — #148. */
export const NOT_FINAL_LABEL = "คะแนนยังไม่สุดท้าย"
