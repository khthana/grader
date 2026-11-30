// Graded Quiz visibility for Students (ADR 0014, #136): a Student sees a
// Graded Quiz once the Sitting Window of their *current* Group has opened (or
// they have an attempt) — anything else is "not found", the same as an
// unknown id. Their window is their Group's; Make-up replaces it from #144.
import type { Queryable } from "@/lib/db"
import type { CourseKey } from "@/lib/courses/types"
import { studentGroupKey } from "@/lib/quizzes/quiz-access"
import { findGradedQuizForCourse } from "./route-helpers"
import { listGradedQuizzes, type GradedQuizDetail } from "./repository"
import { listGroupSittingWindows, listSittingWindows, type SittingWindow } from "./windows"
import { getCountedAttempt, listCountedAttempts, type GradedAttempt } from "./attempt-repository"
import { settleAttempt } from "./grading-repository"
import { codeTries, type CodeTries } from "./lockout"
import { getCodeLockout } from "./lockout-repository"
import { sittingState, studentSittingStatus, type SittingState, type StudentSittingStatus } from "./sitting"
import { gradedQuizItemForStudent, type StudentGradedQuizItem } from "./student-view"

export interface StudentSitting {
  quiz: GradedQuizDetail
  groupKey: string
  window: SittingWindow | null
  state: SittingState
  /** Their counted attempt — a timeout past the grace written down, a submitted one graded (#140). */
  attempt: GradedAttempt | null
  status: StudentSittingStatus
  /** Their wrong Access Codes against the window's current code (#137). */
  code: CodeTries
}

const NO_WINDOW = { opensAt: null, closesAt: null }

/** The Graded Quiz named by `gid` as this Student may see it at `now`, or null. */
export async function resolveStudentSitting(
  db: Queryable,
  course: CourseKey,
  userId: number,
  gid: string,
  now: Date
): Promise<StudentSitting | null> {
  const groupKey = await studentGroupKey(db, course, userId)
  if (groupKey === null) return null
  const quiz = await findGradedQuizForCourse(db, course, gid)
  if (!quiz) return null
  const window = (await listSittingWindows(db, quiz.id)).find((w) => w.groupKey === groupKey) ?? null
  const state = sittingState(window ?? NO_WINDOW, now)
  const stored = await getCountedAttempt(db, quiz.id, userId)
  const attempt = stored && (await settleAttempt(db, stored, now))
  const status = studentSittingStatus(state, attempt, now)
  if (status === null) return null
  const code = codeTries(await getCodeLockout(db, quiz.id, userId), window?.accessCode ?? null)
  return { quiz, groupKey, window, state, attempt, status, code }
}

/** The Graded Quizzes this Student sees, with their status at `now` — [] when not enrolled. */
export async function listGradedQuizzesForStudent(
  db: Queryable,
  course: CourseKey,
  userId: number,
  now: Date
): Promise<StudentGradedQuizItem[]> {
  const groupKey = await studentGroupKey(db, course, userId)
  if (groupKey === null) return []
  const quizzes = await listGradedQuizzes(db, course)
  const ids = quizzes.map((q) => q.id)
  const windows = await listGroupSittingWindows(db, ids, groupKey)
  const attempts = await listCountedAttempts(db, ids, userId)
  return quizzes.flatMap((q) => {
    const window = windows.get(q.id) ?? null
    const state = sittingState(window ?? NO_WINDOW, now)
    const status = studentSittingStatus(state, attempts.get(q.id) ?? null, now)
    return status === null ? [] : [gradedQuizItemForStudent(q, window, state, status)]
  })
}
