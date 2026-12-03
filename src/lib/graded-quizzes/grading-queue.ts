// The short-answer review queue (ADR 0014, #142): one question at a time, every
// Student's answer to it side by side, without names unless staff ask — so
// each answer is judged on its own. Pure and client-safe; the loaders that
// settle the quiz and read it are `grading-queue-loader.ts`.
import { fullName } from "@/lib/users/name"
import type { GradedAnswers } from "./answers"
import type { GradedQuizContent, RubricItem } from "./import"
import type { LiveRosterEntry } from "./live"
import type { QuestionScore, ScoreReview } from "./scoring"

export interface ShortQuestionInfo {
  id: string
  /** Its number in the Version, as staff read it (results table, preview). */
  no: number
  prompt: string
  code: string | null
  points: number
  rubric: RubricItem[]
  sample: string
}

/** The Version's short questions, numbered in file order. */
export function shortQuestions(content: GradedQuizContent): ShortQuestionInfo[] {
  return content.sections
    .flatMap((s) => s.questions)
    .flatMap((q, i) =>
      q.type === "short" && !q.notScored
        ? [{ id: q.id, no: i + 1, prompt: q.prompt, code: q.code, points: q.points, rubric: q.rubric, sample: q.sample }]
        : []
    )
}

export interface QueueItem {
  attemptId: number
  /** Plain text — shown as text, never as HTML. */
  answer: string
  /** null = not reviewed yet. */
  points: number | null
  max: number
  review: ScoreReview | null
  /** Only when staff asked to see names. */
  student?: { userId: number; idCode: string | null; name: string }
}

export interface GradingQueue {
  question: ShortQuestionInfo
  items: QueueItem[]
  total: number
  /** Answers not reviewed yet. */
  remaining: number
}

export type QueueAttempt = { id: number; userId: number; answers: GradedAnswers }

/** The answer to open: the first after `from` (wrapping) still waiting for review, else simply the next one. */
export function nextToReview(items: QueueItem[], from: number): number | null {
  const later = [...items.slice(from + 1), ...items.slice(0, Math.max(0, from))]
  return (later.find((i) => !i.review) ?? items[from + 1] ?? items[0])?.attemptId ?? null
}

/**
 * Every graded attempt's non-blank answer to `question`, by attempt — a blank
 * answer is already 0 and an attempt not graded yet has nothing to review.
 */
export function gradingQueue(
  input: {
    question: ShortQuestionInfo
    attempts: QueueAttempt[]
    scores: Map<number, QuestionScore[]>
    roster: LiveRosterEntry[]
  },
  opts: { showNames: boolean }
): GradingQueue {
  const person = new Map(input.roster.map((r) => [r.userId, r]))
  const items = [...input.attempts]
    .sort((a, b) => a.id - b.id)
    .flatMap((a): QueueItem[] => {
      const score = input.scores.get(a.id)?.find((s) => s.questionId === input.question.id)
      const answer = a.answers[input.question.id]
      if (!score || typeof answer !== "string" || answer.trim() === "") return []
      const review = score.review ?? null
      const item: QueueItem = { attemptId: a.id, answer, points: review ? score.points : null, max: score.max, review }
      const r = person.get(a.userId)
      if (opts.showNames) item.student = { userId: a.userId, idCode: r?.idCode ?? null, name: r ? fullName(r) : "" }
      return [item]
    })
  return { question: input.question, items, total: items.length, remaining: items.filter((i) => !i.review).length }
}

/** Each short question with how many answers wait for review — the queue's question picker. */
export function shortQuestionProgress(
  content: GradedQuizContent,
  attempts: QueueAttempt[],
  scores: Map<number, QuestionScore[]>
): (ShortQuestionInfo & { total: number; remaining: number })[] {
  return shortQuestions(content).map((question) => {
    const { total, remaining } = gradingQueue({ question, attempts, scores, roster: [] }, { showNames: false })
    return { ...question, total, remaining }
  })
}
