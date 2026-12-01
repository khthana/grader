// Thai labels staff read for a Graded Quiz (#145): question types and why an
// attempt was submitted. Client-safe — the one list each, for pages and export.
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
