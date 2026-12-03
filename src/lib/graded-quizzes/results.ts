// The staff score table of a Graded Quiz (#140): every Student on the roster
// with their attempt's state and scores — staff see it before Result Release
// too. `quizResults` is the pure table; `loadQuizResults` settles every attempt
// first (a timeout past its deadline is graded on this read) and reads the rest.
import type { Queryable } from "@/lib/db"
import type { CourseKey } from "@/lib/courses/types"
import type { GradedAnswers } from "./answers"
import { listQuizScores, settleQuiz } from "./grading-repository"
import type { GradedQuizContent } from "./import"
import { listLiveRoster, liveStudent, type LiveRosterEntry, type LiveStudent } from "./live"
import { scoreTotals, type QuestionScore } from "./scoring"
import { attemptStatus, type AttemptTimes, type SubmitReason } from "./sitting"

export type ResultStatus = "not-started" | "in-progress" | "submitted"

export interface ResultRow extends LiveStudent {
  status: ResultStatus
  submitReason: SubmitReason | null
  /** The total of the scored questions; null until graded. */
  earned: number | null
  /** Questions waiting for staff (short answers). */
  pending: number
  /** questionId → points (null = waiting for staff); empty until graded. */
  scores: Record<string, number | null>
}

export interface QuizResults {
  /** In file order, numbered as staff read the Version; `notScored` = an Exit Ticket's short question, no score to show (#195). */
  questions: { id: string; no: number; type: string; max: number; notScored?: true }[]
  rows: ResultRow[]
}

type AttemptOf = AttemptTimes & { id: number; userId: number; answers: GradedAnswers }

export function quizResults(
  input: {
    content: GradedQuizContent
    roster: LiveRosterEntry[]
    attempts: AttemptOf[]
    scores: Map<number, QuestionScore[]>
  },
  now: Date
): QuizResults {
  const questions = input.content.sections
    .flatMap((s) => s.questions)
    .map((q, i) => ({
      id: q.id,
      no: i + 1,
      type: q.type,
      max: q.points,
      ...(q.type === "short" && q.notScored ? { notScored: true as const } : {}),
    }))
  const attemptOf = new Map(input.attempts.map((a) => [a.userId, a]))
  const rows = input.roster.map((r): ResultRow => {
    const student = liveStudent(r)
    const attempt = attemptOf.get(r.userId)
    if (!attempt) return { ...student, status: "not-started", submitReason: null, earned: null, pending: 0, scores: {} }
    const { submitted, reason } = attemptStatus(attempt, now)
    const scores = input.scores.get(attempt.id) ?? []
    const totals = scoreTotals(scores)
    return {
      ...student,
      status: submitted ? "submitted" : "in-progress",
      submitReason: reason,
      earned: scores.length === 0 ? null : totals.earned,
      pending: totals.pending,
      scores: Object.fromEntries(scores.map((s) => [s.questionId, s.points])),
    }
  })
  return { questions, rows }
}

/** What the score table is built from — every counted attempt settled first (the report reuses it, #145). */
export async function loadResultInputs(db: Queryable, course: CourseKey, quizId: number, now: Date) {
  const attempts = await settleQuiz(db, quizId, now)
  return { attempts, scores: await listQuizScores(db, quizId), roster: await listLiveRoster(db, course) }
}

export async function loadQuizResults(
  db: Queryable,
  course: CourseKey,
  quiz: { id: number; content: GradedQuizContent },
  now: Date
): Promise<QuizResults> {
  return quizResults({ content: quiz.content, ...(await loadResultInputs(db, course, quiz.id, now)) }, now)
}
