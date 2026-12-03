// The Exit Ticket report (#198): what the Instructor reads after class to plan
// the next one — submitted out of enrolled; per mcq the share of each choice
// (by the choice, never the shuffled letter); per trace the share with full
// marks and the most common wrong outputs after `normalizeOutput`; per short
// every answer with no name, a sample to read aloud, the file's sample answer
// and rubric. The projector part (mcq + trace) and the CSV come from here too.
// Pure and client-safe: the RNG for the sample is passed in.
import type { GradedAnswer, GradedAnswers } from "./answers"
import type { GradedQuestion, GradedQuizContent, RubricItem } from "./import"
import type { VariantMap } from "./randomize"
import { topCounts, type AnswerCount } from "./report"
import type { QuizResults, ResultRow } from "./results"
import { cents, normalizeOutput, type QuestionScore } from "./scoring"
import { csvText } from "@/lib/csv"

/** How many short answers "สุ่ม" draws. */
export const SAMPLE_SIZE = 15
/** How many of the most common wrong trace outputs are listed. */
export const EXIT_TOP_WRONG = 5

type Base = { id: string; no: number; topic: string; prompt: string; code: string | null }

export type ExitQuestionReport =
  | (Base & {
      type: "mcq"
      /** File order; `percent` of the submitted. */
      choices: { id: string; text: string; correct: boolean; count: number; percent: number }[]
    })
  | (Base & {
      type: "trace"
      /** Percent of the submitted with full marks; null when none submitted. */
      fullPercent: number | null
      wrong: AnswerCount[]
    })
  | (Base & { type: "fill"; fullPercent: number | null })
  | (Base & {
      type: "short"
      /** Every non-blank answer, sorted — no name, no order of submitting. */
      answers: string[]
      /** A first draw of `SAMPLE_SIZE`; the page draws again with `drawSample`. */
      sample: string[]
      sampleAnswer: string
      rubric: RubricItem[]
    })

export interface ExitTicketReport {
  /** The Group filter applied, or null for every Group. */
  group: string | null
  groups: { key: string; label: string }[]
  overview: { enrolled: number; submitted: number }
  questions: ExitQuestionReport[]
}

type ReportAttempt = { id: number; userId: number; variantMap: VariantMap; answers: GradedAnswers }

/** Up to `n` distinct items, drawn with `rng` (a partial Fisher–Yates; `items` untouched). */
export function drawSample<T>(items: T[], n: number, rng: () => number): T[] {
  const pool = [...items]
  const take = Math.min(n, pool.length)
  for (let i = 0; i < take; i++) {
    const j = i + Math.floor(rng() * (pool.length - i))
    ;[pool[i], pool[j]] = [pool[j], pool[i]]
  }
  return pool.slice(0, take)
}

const percentOf = (part: number, whole: number) => (whole ? cents((100 * part) / whole) : 0)
const text = (a: GradedAnswer | undefined) => (typeof a === "string" ? a.trim() : "")

/** One submitted attempt's view of one question. */
type Taken = { answer: GradedAnswer | undefined; score: QuestionScore | undefined }

function questionReport(q: GradedQuestion, no: number, taken: Taken[], rng: () => number): ExitQuestionReport {
  const base: Base = { id: q.id, no, topic: q.topic, prompt: q.prompt, code: "code" in q ? (q.code ?? null) : null }
  const fullPercent = () => {
    const scored = taken.filter((t) => t.score && t.score.points !== null)
    return scored.length ? percentOf(scored.filter((t) => t.score!.points! >= t.score!.max).length, scored.length) : null
  }
  switch (q.type) {
    case "mcq":
      return {
        ...base,
        type: "mcq",
        choices: q.choices.map((c) => {
          const count = taken.filter((t) => t.answer === c.id).length
          return { id: c.id, text: c.text, correct: c.correct, count, percent: percentOf(count, taken.length) }
        }),
      }
    case "trace": {
      const wrong = taken.filter((t) => t.score && t.score.points !== null && t.score.points < t.score.max && text(t.answer))
      return {
        ...base,
        type: "trace",
        code: q.variants.length === 1 ? q.variants[0].code : null,
        fullPercent: fullPercent(),
        wrong: topCounts(
          wrong.map((t) => normalizeOutput(t.answer as string).join("\n")),
          EXIT_TOP_WRONG
        ),
      }
    }
    case "fill":
      return { ...base, type: "fill", fullPercent: fullPercent() }
    case "short": {
      const answers = taken.map((t) => text(t.answer)).filter((a) => a !== "").sort((a, b) => a.localeCompare(b, "th"))
      return {
        ...base,
        type: "short",
        answers,
        sample: drawSample(answers, SAMPLE_SIZE, rng),
        sampleAnswer: q.sample,
        rubric: q.rubric,
      }
    }
  }
}

/** The report (pure): the submitted attempts of `group` (null = every Group), tallied per question. */
export function buildExitTicketReport(input: {
  content: GradedQuizContent
  results: QuizResults
  attempts: ReportAttempt[]
  scores: Map<number, QuestionScore[]>
  groups: { key: string; label: string }[]
  group: string | null
  rng: () => number
}): ExitTicketReport {
  const rows = input.results.rows.filter((r) => input.group === null || r.groupKey === input.group)
  const attemptOf = new Map(input.attempts.map((a) => [a.userId, a]))
  const submitted = rows.flatMap((r) => {
    const a = r.status === "submitted" ? attemptOf.get(r.userId) : undefined
    return a ? [{ attempt: a, scores: input.scores.get(a.id) ?? [] }] : []
  })
  return {
    group: input.group,
    groups: input.groups,
    overview: { enrolled: rows.length, submitted: submitted.length },
    questions: input.content.sections
      .flatMap((s) => s.questions)
      .map((q, i) =>
        questionReport(
          q,
          i + 1,
          submitted.map(({ attempt, scores }) => ({
            answer: attempt.answers[q.id],
            score: scores.find((s) => s.questionId === q.id),
          })),
          input.rng
        )
      ),
  }
}

/** What goes on the projector next class: the mcq and trace parts — no short answers, no names. */
export const exitProjectorQuestions = (report: ExitTicketReport) =>
  report.questions.filter((q) => q.type === "mcq" || q.type === "trace")

const STATUS_LABEL: Record<ResultRow["status"], string> = {
  "not-started": "ไม่ได้ทำ",
  "in-progress": "กำลังทำ",
  submitted: "ส่งแล้ว",
}

/** An answer as a person reads it: an mcq's choice text, a fill's blanks, else the text. */
function answerText(q: GradedQuestion, a: GradedAnswer | undefined): string {
  if (a === undefined) return ""
  if (q.type === "mcq") return q.choices.find((c) => c.id === a)?.text ?? ""
  if (typeof a === "object") return Object.entries(a).map(([k, v]) => `${k}: ${v}`).join(" | ")
  return a
}

/**
 * The CSV (every enrolled Student): id, title and name in their own columns,
 * Group, status, each submitted answer, then each scored question's result (points).
 */
export function exitTicketCsv(content: GradedQuizContent, results: QuizResults, attempts: ReportAttempt[]): string {
  const questions = content.sections.flatMap((s) => s.questions)
  const scored = questions.filter((q) => q.points > 0)
  const attemptOf = new Map(attempts.map((a) => [a.userId, a]))
  const header = [
    "รหัส",
    "คำนำหน้า",
    "ชื่อ",
    "กลุ่ม",
    "สถานะ",
    ...questions.map((q) => `${q.id} คำตอบ`),
    ...scored.map((q) => `${q.id} ผล`),
  ]
  const lines = results.rows.map((r) => {
    // Only a submitted attempt's answers — one still running is a status, not answers yet.
    const a = r.status === "submitted" ? attemptOf.get(r.userId) : undefined
    const score = (id: string) => r.scores[id]
    return [
      r.idCode ?? "",
      r.title ?? "",
      r.name,
      r.groupLabel,
      STATUS_LABEL[r.status],
      ...questions.map((q) => answerText(q, a?.answers[q.id])),
      ...scored.map((q) => (score(q.id) === null || score(q.id) === undefined ? "" : String(score(q.id)))),
    ]
  })
  return csvText([header, ...lines])
}
