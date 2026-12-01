// Loading the short-answer review queue (#142): settle every attempt first (a
// timeout past its deadline is graded on this read, so it joins the queue),
// then shape it with the pure `grading-queue.ts`.
import type { Queryable } from "@/lib/db"
import type { CourseKey } from "@/lib/courses/types"
import { listQuizScores, settleQuiz } from "./grading-repository"
import { gradingQueue, shortQuestionProgress, shortQuestions, type GradingQueue } from "./grading-queue"
import type { GradedQuizContent } from "./import"
import { listLiveRoster } from "./live"

/** The queue of one short question (null = not a short question of the current Version). */
export async function loadGradingQueue(
  db: Queryable,
  course: CourseKey,
  quiz: { id: number; content: GradedQuizContent },
  questionId: string,
  opts: { showNames: boolean },
  now: Date
): Promise<GradingQueue | null> {
  const question = shortQuestions(quiz.content).find((q) => q.id === questionId)
  if (!question) return null
  const attempts = await settleQuiz(db, quiz.id, now)
  const roster = opts.showNames ? await listLiveRoster(db, course) : []
  return gradingQueue({ question, attempts, scores: await listQuizScores(db, quiz.id), roster }, opts)
}

export async function loadShortQuestionProgress(db: Queryable, quiz: { id: number; content: GradedQuizContent }, now: Date) {
  const attempts = await settleQuiz(db, quiz.id, now)
  return shortQuestionProgress(quiz.content, attempts, await listQuizScores(db, quiz.id))
}
