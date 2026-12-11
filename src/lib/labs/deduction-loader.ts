// Reading each Student's Milestone Deduction for a Lab (#220): its tied
// Milestone Check (`graded-quizzes/milestone.ts`), each Student's window there
// (their Make-up's while they have one) and graded attempt, and any lowering
// staff set — shaped by the one rule, `deduction.ts`. A Lab that isn't a
// Project Milestone, or a Milestone with no Check, takes nothing off.
import type { Queryable } from "@/lib/db"
import type { CourseKey } from "@/lib/courses/types"
import { listLiveRoster } from "@/lib/graded-quizzes/live"
import { listCheckQuizzes } from "@/lib/graded-quizzes/milestone"
import { listSittingWindows } from "@/lib/graded-quizzes/windows"
import { listMakeups } from "@/lib/graded-quizzes/makeup-repository"
import { sittingWindowFor } from "@/lib/graded-quizzes/exceptions"
import { sittingState } from "@/lib/graded-quizzes/sitting"
import { listAttemptScores, listQuizScores, settleAttempt, settleQuiz } from "@/lib/graded-quizzes/grading-repository"
import { getCountedAttempt, type GradedAttempt } from "@/lib/graded-quizzes/attempt-repository"
import type { QuestionScore } from "@/lib/graded-quizzes/scoring"
import { withTransaction } from "@/lib/db"
import { scoreTotals } from "@/lib/graded-quizzes/scoring"
import { isProjectMilestone } from "./category"
import {
  checkOutcomeOf,
  Deductions,
  milestoneDeduction,
  isLoweredPercent,
  type DeductionOverride,
  type MilestoneDeduction,
} from "./deduction"

const NO_WINDOW = { opensAt: null, closesAt: null }

/**
 * Every rostered Student's deduction for `lab` at `now` — or only `userId`'s
 * (a Student's own page and Scorebook: their attempt alone is settled, never
 * the class's). Several Checks tied to one Milestone: the first created decides.
 */
export async function loadDeductions(
  db: Queryable,
  course: CourseKey,
  lab: { id: number; category: string },
  now: Date,
  opts: { userId?: number } = {}
): Promise<Deductions> {
  if (!isProjectMilestone(lab)) return new Deductions()
  const [check] = await listCheckQuizzes(db, course, lab.id)
  if (!check) return new Deductions()

  const roster = (await listLiveRoster(db, course)).filter((r) => opts.userId === undefined || r.userId === opts.userId)
  const windows = await listSittingWindows(db, check.id)
  const makeups = new Map((await listMakeups(db, check.id)).map((m) => [m.userId, m]))
  const { attempts, scores } = await settledAttempts(db, check.id, now, opts.userId)
  const overrides = await listDeductionOverrides(db, lab.id)

  const byUser = new Map<number, MilestoneDeduction>()
  for (const { userId, groupKey } of roster) {
    const groupWindow = windows.find((w) => w.groupKey === groupKey) ?? null
    const { window } = sittingWindowFor(groupKey, groupWindow, makeups.get(userId) ?? null)
    const attempt = attempts.get(userId)
    const rows = attempt ? scores.get(attempt.id) : undefined
    const graded = !attempt ? null : rows && rows.length > 0 ? { earned: scoreTotals(rows).earned } : "ungraded"
    const outcome = checkOutcomeOf(sittingState(window ?? NO_WINDOW, now), graded, check.maxScore)
    byUser.set(userId, milestoneDeduction(outcome, overrides.get(userId) ?? null))
  }
  return new Deductions(byUser)
}

/** The Check's counted attempts, settled at `now`, and their scores — one Student's alone when `userId` is given. */
async function settledAttempts(
  db: Queryable,
  checkId: number,
  now: Date,
  userId: number | undefined
): Promise<{ attempts: Map<number, GradedAttempt>; scores: Map<number, QuestionScore[]> }> {
  if (userId === undefined) {
    const attempts = new Map((await settleQuiz(db, checkId, now)).map((a) => [a.userId, a]))
    return { attempts, scores: await listQuizScores(db, checkId) }
  }
  const stored = await getCountedAttempt(db, checkId, userId)
  if (!stored) return { attempts: new Map(), scores: new Map() }
  const attempt = await settleAttempt(db, stored, now)
  return { attempts: new Map([[userId, attempt]]), scores: new Map([[attempt.id, await listAttemptScores(db, attempt.id)]]) }
}

/** Staff's lowered deductions for a Lab, by Student (a stored row the rule doesn't know is skipped). */
export async function listDeductionOverrides(db: Queryable, labId: number): Promise<Map<number, DeductionOverride>> {
  const { rows } = await db.query<{ user_id: number; percent: number; reason: string }>(
    `SELECT user_id, percent, reason FROM lab_milestone_deductions WHERE lab_id = $1::int`,
    [labId]
  )
  const overrides = new Map<number, DeductionOverride>()
  for (const r of rows) if (isLoweredPercent(r.percent)) overrides.set(r.user_id, { percent: r.percent, reason: r.reason })
  return overrides
}

/** Lower one Student's 30% deduction (replacing any earlier lowering), in one transaction. */
export async function saveDeductionOverride(
  labId: number,
  userId: number,
  override: DeductionOverride,
  setBy: number
): Promise<void> {
  await withTransaction(async (tx) => {
    await clearDeductionOverride(tx, labId, userId)
    await tx.query(
      `INSERT INTO lab_milestone_deductions (lab_id, user_id, percent, reason, set_by) VALUES ($1::int, $2::int, $3::int, $4, $5::int)`,
      [labId, userId, override.percent, override.reason, setBy]
    )
  })
}

/** Back to the rule's 30%. */
export async function clearDeductionOverride(db: Queryable, labId: number, userId: number): Promise<void> {
  await db.query(`DELETE FROM lab_milestone_deductions WHERE lab_id = $1::int AND user_id = $2::int`, [labId, userId])
}
