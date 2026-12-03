// The Graded Quiz report (ADR 0014, #145): what staff read of a quiz once it
// has been sat — the overview (submitted vs roster, average), per question the
// share of full marks and the average, mcq picks by choice text (never the
// shuffled letter), the most common wrong trace outputs (after
// `normalizeOutput`) and wrong fill answers per blank, the average per trace
// Variant — and the two Excel sheets. Only counted attempts that have been
// graded count, with each question's effective score (`QuestionScore.points`).
// Pure and client-safe; `report-loader.ts` settles the quiz and reads it.
import type { GradedAnswer, GradedAnswers } from "./answers"
import { noEvents, type EventCounts } from "./events"
import type { GradedQuestion, GradedQuizContent } from "./import"
import { QUESTION_TYPE_LABELS } from "./labels"
import type { VariantMap } from "./randomize"
import type { QuizResults, ResultRow } from "./results"
import { cents, normalizeOutput, type QuestionScore } from "./scoring"
import { SUBMIT_REASON_LABELS } from "./labels"

/** How many of the most common wrong answers are listed (trace, and per fill blank). */
export const TOP_WRONG = 10

export interface AnswerCount {
  text: string
  count: number
}

export interface QuestionReport {
  id: string
  no: number
  type: GradedQuestion["type"]
  topic: string
  points: number
  /** Graded attempts with a score for this question (a short answer not yet reviewed is left out). */
  scored: number
  /** Percent of `scored` that got full marks; null when none. */
  fullPercent: number | null
  average: number | null
  /** mcq: every choice in file order with how many picked it. */
  choices?: (AnswerCount & { id: string; correct: boolean })[]
  /** fill: the most common wrong answers per blank. */
  blanks?: { id: string; wrong: AnswerCount[] }[]
  /** trace: per Variant (file order) its average and most common wrong outputs, normalized — each Variant expects its own. */
  variants?: { id: string; scored: number; average: number | null; wrongAnswers: AnswerCount[] }[]
}

export interface ReportStudent extends ResultRow {
  versionNo: number | null
  events: EventCounts
}

export interface GradedQuizReport {
  /** The Group filter applied, or null for every Group. */
  group: string | null
  groups: { key: string; label: string }[]
  /** `graded` = attempts scored; `complete` = graded with no short answer waiting — `average` is over those. */
  overview: { enrolled: number; submitted: number; graded: number; complete: number; average: number | null; max: number }
  questions: QuestionReport[]
  students: ReportStudent[]
}

type ReportAttempt = { id: number; userId: number; versionId: number; variantMap: VariantMap; answers: GradedAnswers }

const mean = (ns: number[]) => (ns.length ? cents(ns.reduce((a, b) => a + b, 0) / ns.length) : null)

/** Answers counted, most common first (ties keep the order first seen), at most `limit`. */
export function topCounts(texts: string[], limit = TOP_WRONG): AnswerCount[] {
  const counts = new Map<string, number>()
  for (const t of texts) counts.set(t, (counts.get(t) ?? 0) + 1)
  return [...counts]
    .map(([text, count]) => ({ text, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, limit)
}

/** One graded attempt's view of one question: the answer, its Variant and the score. */
type Taken = { answer: GradedAnswer | undefined; variantId: string | undefined; score: QuestionScore }

function questionReport(q: GradedQuestion, no: number, taken: Taken[]): QuestionReport {
  const scored = taken.filter((t): t is Taken & { score: { points: number } } => t.score.points !== null)
  const base: QuestionReport = {
    id: q.id,
    no,
    type: q.type,
    topic: q.topic,
    points: q.points,
    scored: scored.length,
    fullPercent: scored.length ? cents((100 * scored.filter((t) => t.score.points >= t.score.max).length) / scored.length) : null,
    average: mean(scored.map((t) => t.score.points)),
  }
  switch (q.type) {
    case "mcq":
      return {
        ...base,
        choices: q.choices.map((c) => ({
          id: c.id,
          text: c.text,
          correct: c.correct,
          count: taken.filter((t) => t.answer === c.id).length,
        })),
      }
    case "trace":
      return {
        ...base,
        variants: q.variants.map((v) => {
          const of = scored.filter((t) => t.variantId === v.id)
          const wrong = of.filter((t) => t.score.points < t.score.max && typeof t.answer === "string" && t.answer.trim() !== "")
          return {
            id: v.id,
            scored: of.length,
            average: mean(of.map((t) => t.score.points)),
            wrongAnswers: topCounts(wrong.map((t) => normalizeOutput(t.answer as string).join("\n"))),
          }
        }),
      }
    case "fill":
      return {
        ...base,
        blanks: q.blanks.map((b) => ({
          id: b.id,
          wrong: topCounts(
            taken.flatMap((t) => {
              const detail = t.score.detail
              const given = t.answer && typeof t.answer === "object" ? (t.answer[b.id] ?? "").trim() : ""
              const result = detail.type === "fill" ? detail.blanks.find((x) => x.id === b.id) : undefined
              return given !== "" && result && !result.correct ? [given] : []
            })
          ),
        })),
      }
    case "short":
      return base
  }
}

/** The report (pure): the score table narrowed to `group`, tallied per question. */
export function buildGradedQuizReport(input: {
  content: GradedQuizContent
  results: QuizResults
  attempts: ReportAttempt[]
  scores: Map<number, QuestionScore[]>
  events: Map<number, EventCounts>
  versionNos: Map<number, number>
  groups: { key: string; label: string }[]
  group: string | null
}): GradedQuizReport {
  const rows = input.results.rows.filter((r) => input.group === null || r.groupKey === input.group)
  const attemptOf = new Map(input.attempts.map((a) => [a.userId, a]))
  const graded = rows.flatMap((r) => {
    const a = attemptOf.get(r.userId)
    const scores = a && r.earned !== null ? input.scores.get(a.id) : undefined
    return a && scores ? [{ attempt: a, scores }] : []
  })

  const questions = input.content.sections
    .flatMap((s) => s.questions)
    .map((q, i) =>
      questionReport(
        q,
        i + 1,
        graded.flatMap(({ attempt, scores }) => {
          const score = scores.find((s) => s.questionId === q.id)
          return score ? [{ answer: attempt.answers[q.id], variantId: attempt.variantMap[q.id], score }] : []
        })
      )
    )

  const complete = rows.filter((r) => r.earned !== null && r.pending === 0)
  const students = rows.map((r): ReportStudent => {
    const a = attemptOf.get(r.userId)
    return {
      ...r,
      versionNo: a ? (input.versionNos.get(a.versionId) ?? null) : null,
      events: input.events.get(r.userId) ?? noEvents(),
    }
  })

  return {
    group: input.group,
    groups: input.groups,
    overview: {
      enrolled: rows.length,
      submitted: rows.filter((r) => r.status === "submitted").length,
      graded: graded.length,
      complete: complete.length,
      average: mean(complete.map((r) => r.earned as number)),
      max: input.content.maxScore,
    },
    questions,
    students,
  }
}

const countsText = (items: AnswerCount[]) => items.map((a) => `${a.text.replace(/\n/g, " ⏎ ")} (${a.count})`).join(" · ")

/** The answers part of one question's row: mcq picks, wrong trace outputs, wrong fill answers per blank. */
function answersText(q: QuestionReport): string {
  if (q.choices) return q.choices.map((c) => `${c.correct ? "✓ " : ""}${c.text}: ${c.count}`).join(" · ")
  if (q.variants) return q.variants.map((v) => `${v.id}: ${countsText(v.wrongAnswers) || "-"}`).join(" | ")
  if (q.blanks) return q.blanks.map((b) => `${b.id}: ${countsText(b.wrong) || "-"}`).join(" | ")
  return ""
}

/** The report as two Excel sheets: รายคน and รายข้อ (rows of cells). */
export function gradedQuizReportSheets(report: GradedQuizReport): { students: unknown[][]; questions: unknown[][] } {
  const qs = report.questions
  const students = [
    [
      "รหัส",
      "คำนำหน้า",
      "ชื่อ",
      "กลุ่ม",
      "Version",
      ...qs.map((q) => `ข้อ ${q.no} (${q.id})`),
      "รวม",
      "เต็ม",
      "เหตุผลการส่ง",
      "จำนวนการวางข้อความ",
      "จำนวนการสลับหน้าต่าง",
    ],
    ...report.students.map((s) => [
      s.idCode ?? "",
      s.title ?? "",
      s.name,
      s.groupLabel,
      s.versionNo,
      ...qs.map((q) => s.scores[q.id] ?? null),
      s.earned,
      report.overview.max,
      s.submitReason ? SUBMIT_REASON_LABELS[s.submitReason] : "",
      s.events.paste_blocked,
      s.events.visibility,
    ]),
  ]
  const questions = [
    ["ข้อ", "id", "ประเภท", "หัวข้อ", "เต็ม", "จำนวนที่ตรวจ", "ร้อยละที่ได้เต็ม", "คะแนนเฉลี่ย", "ตัวเลือก / คำตอบผิดที่พบบ่อย", "เฉลี่ยต่อ variant"],
    ...qs.map((q) => [
      q.no,
      q.id,
      QUESTION_TYPE_LABELS[q.type],
      q.topic,
      q.points,
      q.scored,
      q.fullPercent,
      q.average,
      answersText(q),
      (q.variants ?? []).map((v) => `${v.id}: ${v.average ?? "-"} (${v.scored} คน)`).join(" · "),
    ]),
  ]
  return { students, questions }
}
