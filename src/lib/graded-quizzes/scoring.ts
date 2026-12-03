// Answer scoring (ADR 0014, #140): the one rule for what an answer to a
// Graded Quiz question is worth. Pure — no DB; the server alone calls it, so a
// score never comes from the client.
//   mcq   → the stable choice id against the correct one
//   fill  → per blank: trimmed, case-sensitive, any accepted answer; `ignoreSpaces` drops every space
//   trace → normalized lines; `lcs` gives partial credit by the longest common
//           subsequence (extra lines count against it), `exact` all or nothing
//   short → pending (null) — staff score it; a blank one is 0, there is nothing to score
import type { GradedAnswer, GradedAnswers } from "./answers"
import type { FillBlank, GradedQuestion, GradedQuizContent } from "./import"
import type { VariantMap } from "./randomize"

export type TraceLineStatus = "match" | "missing" | "extra"
export interface TraceLine {
  text: string
  /** match = in both; missing = expected but not written; extra = written but not expected. */
  status: TraceLineStatus
}

export type ScoreDetail =
  | { type: "mcq"; correct: boolean }
  | { type: "fill"; blanks: { id: string; correct: boolean; points: number }[] }
  | { type: "trace"; variantId: string; matched: number; ratio: number; diff: TraceLine[] }
  | { type: "short" }

export interface AnswerScore {
  /** null = not scored automatically (short), waiting for staff. */
  points: number | null
  max: number
  detail: ScoreDetail
}

/** Points are kept to 2 decimals — `NUMERIC(6,2)` — so 0.1 + 0.2 never shows up. */
export const cents = (n: number) => Math.round(n * 100) / 100
const isCents = (n: number) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-9

/** The one rule for points staff give a question (review #142, override #144): 0 … `max`, ≤ 2 decimals → the points, else null. */
export function staffPoints(p: unknown, max: number): number | null {
  return typeof p === "number" && Number.isFinite(p) && p >= 0 && p <= max && isCents(p) ? cents(p) : null
}

export const staffPointsError = (max: number) => `คะแนนต้องอยู่ระหว่าง 0 ถึง ${max} (ทศนิยมไม่เกิน 2 ตำแหน่ง)`

/** quiz.md §5.1: `\r\n` → `\n`, each line trimmed with runs of spaces / tabs made one, blank lines dropped. */
export function normalizeOutput(text: string): string[] {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.trim().replace(/[ \t]+/g, " "))
    .filter((l) => l !== "")
}

/** The longest common subsequence of two line lists, walked out as a diff in order (also the Verifier report's diff). */
export function lineDiff(expected: string[], answer: string[]): TraceLine[] {
  const n = expected.length
  const m = answer.length
  const len = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      len[i][j] = expected[i] === answer[j] ? len[i + 1][j + 1] + 1 : Math.max(len[i + 1][j], len[i][j + 1])
    }
  }
  const diff: TraceLine[] = []
  let i = 0
  let j = 0
  while (i < n || j < m) {
    if (i < n && j < m && expected[i] === answer[j]) {
      diff.push({ text: expected[i++], status: "match" })
      j++
    } else if (j < m && (i === n || len[i][j + 1] >= len[i + 1][j])) {
      diff.push({ text: answer[j++], status: "extra" })
    } else {
      diff.push({ text: expected[i++], status: "missing" })
    }
  }
  return diff
}

function scoreTrace(q: Extract<GradedQuestion, { type: "trace" }>, variantId: string | null, answer: string): AnswerScore {
  const variant = q.variants.find((v) => v.id === variantId) ?? q.variants[0]
  const expected = normalizeOutput(variant.expected)
  const written = normalizeOutput(answer)
  const diff = lineDiff(expected, written)
  const matched = diff.filter((l) => l.status === "match").length
  const longest = Math.max(expected.length, written.length)
  const ratio = longest === 0 ? 1 : matched / longest
  const { mode, floor, round } = q.scoring
  let points: number
  if (mode === "exact") points = matched === expected.length && matched === written.length ? q.points : 0
  else {
    const credit = Math.max(0, (ratio - floor) / (1 - floor))
    // A hair of slack so 2 × 0.75 / 0.5 doesn't floor to 2 on a float rounding.
    points = Math.floor((q.points * credit) / round + 1e-9) * round
  }
  return {
    points: cents(points),
    max: q.points,
    detail: { type: "trace", variantId: variant.id, matched, ratio: cents(ratio), diff },
  }
}

const blankText = (blank: FillBlank, text: string) => (blank.ignoreSpaces ? text.replace(/\s+/g, "") : text.trim())

function scoreFill(q: Extract<GradedQuestion, { type: "fill" }>, answer: Record<string, string>): AnswerScore {
  const blanks = q.blanks.map((b) => {
    const given = blankText(b, answer[b.id] ?? "")
    const correct = given !== "" && b.answers.some((a) => blankText(b, a) === given)
    return { id: b.id, correct, points: correct ? b.points : 0 }
  })
  return {
    points: cents(blanks.reduce((sum, b) => sum + b.points, 0)),
    max: q.points,
    detail: { type: "fill", blanks },
  }
}

/** What one answer is worth. `variantId` is the attempt's Variant for a trace (else ignored). */
export function scoreAnswer(question: GradedQuestion, variantId: string | null, answer: GradedAnswer | undefined): AnswerScore {
  const text = typeof answer === "string" ? answer : ""
  switch (question.type) {
    case "mcq": {
      const correct = question.choices.some((c) => c.correct && c.id === answer)
      return { points: correct ? question.points : 0, max: question.points, detail: { type: "mcq", correct } }
    }
    case "fill":
      return scoreFill(question, typeof answer === "object" ? answer : {})
    case "trace":
      return scoreTrace(question, variantId, text)
    case "short":
      // An Exit Ticket's short answer (#195) carries no score: never pending.
      if (question.notScored) return { points: 0, max: 0, detail: { type: "short" } }
      return { points: text.trim() === "" ? 0 : null, max: question.points, detail: { type: "short" } }
  }
}

/** Staff's review of a short answer (#142) — `points` replaces the automatic score once reviewed. */
export interface ScoreReview {
  rubricIds: string[]
  points: number
  reason: string
  comment: string
  reviewer: { id: number; name: string } | null
  reviewedAt: string
}

/** Staff's override of an automatically scored question for one Student (#144) — always with a reason. */
export interface ScoreOverride {
  points: number
  reason: string
  by: { id: number; name: string } | null
  at: string
}

export interface QuestionScore extends AnswerScore {
  questionId: string
  /** Present once staff reviewed it; `points` is then `effectivePoints`. */
  review?: ScoreReview | null
  /** Present while staff's override stands (#144); `points` is then `effectivePoints`. */
  override?: ScoreOverride | null
  /** The automatic score itself (null = pending) — `points` is the score that counts. */
  auto?: number | null
}

/**
 * The one rule for a question's score: staff's override when there is one
 * (#144), else staff's review of a short answer (#142), else the automatic
 * score (null = pending).
 */
export function effectivePoints(
  auto: number | null,
  review: { points: number } | null | undefined,
  override?: { points: number } | null
): number | null {
  if (override) return override.points
  return review ? review.points : auto
}

/** Every question of the Version scored, in file order. */
export function gradeAttempt(
  content: GradedQuizContent,
  attempt: { variantMap: VariantMap; answers: GradedAnswers }
): QuestionScore[] {
  return content.sections.flatMap((s) =>
    s.questions.map((q) => ({
      questionId: q.id,
      ...scoreAnswer(q, attempt.variantMap[q.id] ?? null, attempt.answers[q.id]),
    }))
  )
}

/** An attempt's total: the scored questions summed, out of every question's maximum; `pending` waits for staff. */
export function scoreTotals(scores: AnswerScore[]): { earned: number; max: number; pending: number } {
  const scored = scores.filter((s) => s.points !== null)
  return {
    earned: cents(scored.reduce((n, s) => n + (s.points ?? 0), 0)),
    max: cents(scores.reduce((n, s) => n + s.max, 0)),
    pending: scores.length - scored.length,
  }
}
