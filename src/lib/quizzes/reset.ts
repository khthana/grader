// Reset (ล้างการทดสอบ) a Pre/Post-test Quiz (#206): both rounds' Round Windows
// unscheduled and every Quiz Attempt deleted; the questions stay. A Quiz has no
// release, so only the typed title guards it (`lib/reset/confirm.ts`).
import type { Queryable } from "@/lib/db"
import type { ResetSummary } from "@/lib/reset/confirm"
import { namesOfUsers } from "@/lib/reset/students"

/**
 * What a reset would delete. Locks the Quiz row (`FOR UPDATE`), so inside the
 * reset's transaction a new attempt cannot slip past the check.
 */
export async function quizResetSummary(db: Queryable, quizId: number): Promise<ResetSummary> {
  const { rows } = await db.query<{ title: string }>(`SELECT title FROM quizzes WHERE id = $1::int FOR UPDATE`, [quizId])
  const attempts = await db.query<{ user_id: number }>(`SELECT user_id FROM quiz_attempts WHERE quiz_id = $1::int`, [quizId])
  const students = await namesOfUsers(db, attempts.rows.map((r) => r.user_id))
  return { title: rows[0].title, released: false, students }
}

/** Delete every attempt and window; returns how many Round Windows were set. Run in the caller's transaction. */
export async function resetQuiz(db: Queryable, quizId: number): Promise<{ windows: number }> {
  await db.query(`DELETE FROM quiz_attempts WHERE quiz_id = $1::int`, [quizId])
  const { rows } = await db.query(`DELETE FROM quiz_windows WHERE quiz_id = $1::int RETURNING round`, [quizId])
  return { windows: rows.length }
}
