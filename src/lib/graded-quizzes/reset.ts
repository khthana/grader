// Reset (ล้างการทดสอบ) a Graded Quiz (#205): back to just after import. Every
// Sitting Window unscheduled (its Access Code with it), Make-up Sittings and
// code lockouts gone, every Graded Attempt deleted with its scores, score
// history and Attempt Events — deleted, not voided. The content, its Versions
// and the time per person stay. The confirmation rule is `lib/reset/confirm.ts`.
import type { Queryable } from "@/lib/db"
import type { ResetSummary } from "@/lib/reset/confirm"
import { namesOfUsers } from "@/lib/reset/students"

/**
 * What a reset would delete. Locks the Graded Quiz row (`FOR UPDATE`), so inside
 * the reset's transaction a release or a new attempt cannot slip past the check.
 */
export async function gradedResetSummary(db: Queryable, gradedQuizId: number): Promise<ResetSummary> {
  const { rows } = await db.query<{ title: string; released: boolean }>(
    `SELECT title, released_at IS NOT NULL AS released FROM graded_quizzes WHERE id = $1::int FOR UPDATE`,
    [gradedQuizId]
  )
  const attempts = await db.query<{ user_id: number }>(
    `SELECT user_id FROM graded_attempts WHERE graded_quiz_id = $1::int`,
    [gradedQuizId]
  )
  const students = await namesOfUsers(db, attempts.rows.map((r) => r.user_id))
  return { title: rows[0].title, released: rows[0].released, students }
}

/** Delete everything a reset clears; returns how many Group windows were set. Run in the caller's transaction. */
export async function resetGradedQuiz(db: Queryable, gradedQuizId: number): Promise<{ windows: number }> {
  const attempts = `attempt_id IN (SELECT id FROM graded_attempts WHERE graded_quiz_id = $1::int)`
  await db.query(`DELETE FROM graded_score_history WHERE ${attempts}`, [gradedQuizId])
  await db.query(`DELETE FROM graded_attempt_scores WHERE ${attempts}`, [gradedQuizId])
  await db.query(`DELETE FROM graded_attempt_events WHERE graded_quiz_id = $1::int`, [gradedQuizId])
  await db.query(`DELETE FROM graded_attempts WHERE graded_quiz_id = $1::int`, [gradedQuizId])
  await db.query(`DELETE FROM graded_quiz_makeups WHERE graded_quiz_id = $1::int`, [gradedQuizId])
  await db.query(`DELETE FROM graded_code_lockouts WHERE graded_quiz_id = $1::int`, [gradedQuizId])
  const { rows } = await db.query<{ group_key: string }>(
    `DELETE FROM graded_quiz_windows WHERE graded_quiz_id = $1::int RETURNING group_key`,
    [gradedQuizId]
  )
  return { windows: rows.length }
}
