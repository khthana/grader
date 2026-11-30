// Test seeding for Graded Quizzes (#136): the Week 3 quiz, Sitting Windows and
// attempts set relative to the real clock (no clock seam — ADR 0014 testing).
import type { Queryable } from "@/lib/db"
import type { CourseKey } from "@/lib/courses/types"
import { parseGradedQuizImport } from "@/lib/graded-quizzes/import"
import { createGradedQuiz, getGradedQuizForCourse } from "@/lib/graded-quizzes/repository"
import { saveSittingWindows } from "@/lib/graded-quizzes/windows"
import { startAttempt } from "@/lib/graded-quizzes/attempt-repository"
import { firstVariantMap } from "@/lib/graded-quizzes/student-view"
import w03 from "@/lib/graded-quizzes/fixtures/w03-quiz.json"

export const MINUTE = 60_000
export const ACCESS_CODE = "4821"

/** The Week 3 Graded Quiz (20 minutes, 5 questions, 6 points) as Version 1. */
export async function seedGradedQuiz(db: Queryable, key: CourseKey, createdBy: number): Promise<number> {
  const parsed = parseGradedQuizImport(w03, { language: "cpp" })
  if (!parsed.ok) throw new Error("W3 fixture does not parse")
  return createGradedQuiz(db, key, { weekId: null, content: parsed.quiz, createdBy })
}

export type SittingPhase = "not-open" | "open" | "closed"

/** One Group's Sitting Window, not yet open / open (for an hour) / closed now, with ACCESS_CODE. */
export function setSittingWindow(db: Queryable, quizId: number, groupKey: string, phase: SittingPhase) {
  const at = (min: number) => new Date(Date.now() + min * MINUTE)
  const times = {
    "not-open": { opensAt: at(60), closesAt: at(120) },
    open: { opensAt: at(-5), closesAt: at(60) },
    closed: { opensAt: at(-120), closesAt: at(-60) },
  }[phase]
  return saveSittingWindows(db, quizId, [{ groupKey, ...times, accessCode: ACCESS_CODE }])
}

/** An attempt started `startedMinAgo` minutes ago whose deadline is `deadlineInMs` from now. */
export async function seedAttempt(
  db: Queryable,
  key: CourseKey,
  quizId: number,
  userId: number,
  opts: { startedMinAgo: number; deadlineInMs: number }
) {
  const quiz = await getGradedQuizForCourse(db, key, quizId)
  if (!quiz) throw new Error("no quiz")
  const { attempt } = await startAttempt(db, {
    gradedQuizId: quizId,
    userId,
    versionId: quiz.versionId,
    startedAt: new Date(Date.now() - opts.startedMinAgo * MINUTE),
    deadlineAt: new Date(Date.now() + opts.deadlineInMs),
    variantMap: firstVariantMap(quiz.content),
  })
  return attempt
}
