// A Graded Attempt's answers (ADR 0014, #136): the shape one saved answer
// takes per question type, and the check every save goes through. Pure — the
// client uses `isAnswered` too.
//   mcq   → the choice id (the file's letter — stable whatever order is shown)
//   trace → the output text, short → the text
//   fill  → { blankId: text | option }
import type { GradedQuestion } from "./import"

export type GradedAnswer = string | Record<string, string>

/** questionId → answer. */
export type GradedAnswers = Record<string, GradedAnswer>

/** The longest trace answer, or short answer with no `maxChars`. */
export const MAX_TEXT_ANSWER = 5000
const MAX_BLANK = 200

type Parsed = { ok: true; answer: GradedAnswer | null } | { ok: false; error: string }
const bad = (error: string): Parsed => ({ ok: false, error })

/** Check one answer against its question; null clears it. */
export function parseAnswer(question: GradedQuestion, value: unknown): Parsed {
  if (value === null) return { ok: true, answer: null }
  switch (question.type) {
    case "mcq":
      if (typeof value !== "string" || !question.choices.some((c) => c.id === value)) return bad("ไม่มีตัวเลือกนี้")
      return { ok: true, answer: value }
    case "trace":
    case "short": {
      const max = question.type === "short" ? (question.maxChars ?? MAX_TEXT_ANSWER) : MAX_TEXT_ANSWER
      if (typeof value !== "string") return bad("คำตอบต้องเป็นข้อความ")
      if (value.length > max) return bad(`คำตอบยาวเกิน ${max} ตัวอักษร`)
      return { ok: true, answer: value }
    }
    case "fill": {
      if (typeof value !== "object" || Array.isArray(value)) return bad("คำตอบไม่ถูกต้อง")
      const answer: Record<string, string> = {}
      for (const [id, v] of Object.entries(value as Record<string, unknown>)) {
        const blank = question.blanks.find((b) => b.id === id)
        if (!blank) return bad(`ไม่มีช่อง ${id}`)
        if (typeof v !== "string" || v.length > MAX_BLANK) return bad(`ช่อง ${id} ไม่ถูกต้อง`)
        if (blank.kind === "select" && v !== "" && !blank.options.includes(v)) return bad(`ช่อง ${id} ไม่มีตัวเลือกนี้`)
        answer[id] = v
      }
      return { ok: true, answer }
    }
    default:
      return bad("ไม่รู้จักประเภทข้อ")
  }
}

/** Does a saved answer say anything? A fill counts once any blank is filled. */
export function isAnswered(answer: GradedAnswer | null | undefined): boolean {
  if (answer === null || answer === undefined) return false
  if (typeof answer === "string") return answer.trim() !== ""
  return Object.values(answer).some((v) => v.trim() !== "")
}
