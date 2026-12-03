// Loading the Graded Quiz section of the Gradebook / Scorebook (#146): every
// released Graded Quiz settled first (a timeout past its deadline is graded on
// this read), each counted attempt's effective total, shaped by `scores.ts`.
// Only released ones are settled — `scores.ts` drops the rest anyway. Not
// `results.ts#loadResultInputs`: that reads the roster per quiz; here it is
// read once. A short answer unreviewed at release counts 0 (`scoreTotals`) and
// is passed on as `pending` (#148).
import type { Queryable } from "@/lib/db"
import type { CourseRecord } from "@/lib/courses/types"
import { listQuizScores, settleQuiz } from "./grading-repository"
import { listLiveRoster } from "./live"
import { kindRules } from "./kind"
import { listGradedQuizzes } from "./repository"
import { buildGradedQuizSection, type GradedQuizSection } from "./scores"
import { scoreTotals } from "./scoring"

/** `userId` narrows the rows to one Student (their Scorebook); omitted = the whole roster (the Gradebook). */
export async function loadGradedQuizSection(
  db: Queryable,
  course: Pick<CourseRecord, "code" | "year" | "semester" | "gradedQuizCategory">,
  now: Date,
  opts: { userId?: number } = {}
): Promise<GradedQuizSection> {
  // Only kinds that count toward the grade (#195): an Exit Ticket never reaches it.
  const released = (await listGradedQuizzes(db, course)).filter(
    (q) => q.releasedAt !== null && kindRules(q.kind).countsTowardGrade
  )
  const quizzes = []
  for (const q of released) {
    const attempts = await settleQuiz(db, q.id, now)
    const scores = await listQuizScores(db, q.id)
    const earned = new Map<number, number | null>()
    const pending = new Map<number, number>()
    for (const a of attempts) {
      const rows = scores.get(a.id) ?? []
      if (rows.length === 0) {
        earned.set(a.userId, null)
        continue
      }
      const totals = scoreTotals(rows)
      earned.set(a.userId, totals.earned)
      pending.set(a.userId, totals.pending)
    }
    quizzes.push({ id: q.id, title: q.title, weekNo: q.weekNo, max: q.maxScore, releasedAt: q.releasedAt, earned, pending })
  }
  const roster = await listLiveRoster(db, course)
  const students = roster
    .filter((r) => opts.userId === undefined || r.userId === opts.userId)
    .map(({ userId, idCode, title, name }) => ({ userId, idCode, title, name }))
  return buildGradedQuizSection({ settings: course.gradedQuizCategory, quizzes, students })
}
