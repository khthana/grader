// Access Code lockout storage (#137): the wrong-code count per (Graded Quiz ×
// Student) and the `wrong_code` Attempt Event each one leaves. The rule for
// what a count means is `lockout.ts#codeTries`.
import type { Queryable } from "@/lib/db"
import { codeTries, type CodeLockout, type CodeTries } from "./lockout"

export interface StoredCodeLockout extends CodeLockout {
  userId: number
}

interface LockoutRow {
  user_id: number
  access_code: string | null
  wrong_count: number
}

const toLockout = (r: LockoutRow): StoredCodeLockout => ({
  userId: r.user_id,
  accessCode: r.access_code,
  wrongCount: r.wrong_count,
})

export async function getCodeLockout(db: Queryable, gradedQuizId: number, userId: number): Promise<CodeLockout | null> {
  const { rows } = await db.query<LockoutRow>(
    `SELECT user_id, access_code, wrong_count FROM graded_code_lockouts
     WHERE graded_quiz_id = $1::int AND user_id = $2::int`,
    [gradedQuizId, userId]
  )
  return rows.length === 0 ? null : toLockout(rows[0])
}

export async function listCodeLockouts(db: Queryable, gradedQuizId: number): Promise<StoredCodeLockout[]> {
  const { rows } = await db.query<LockoutRow>(
    `SELECT user_id, access_code, wrong_count FROM graded_code_lockouts WHERE graded_quiz_id = $1::int`,
    [gradedQuizId]
  )
  return rows.map(toLockout)
}

/**
 * One wrong code typed against `accessCode` (the window's current one): count
 * it — a count kept against an earlier code starts again — and note it as a
 * `wrong_code` Attempt Event. Run inside the caller's transaction.
 */
export async function recordWrongCode(
  db: Queryable,
  input: { gradedQuizId: number; userId: number; accessCode: string; typed: string; at: Date }
): Promise<CodeTries> {
  const before = codeTries(await getCodeLockout(db, input.gradedQuizId, input.userId), input.accessCode)
  const wrongCount = before.wrongCount + 1
  await db.query(`DELETE FROM graded_code_lockouts WHERE graded_quiz_id = $1::int AND user_id = $2::int`, [
    input.gradedQuizId,
    input.userId,
  ])
  await db.query(
    `INSERT INTO graded_code_lockouts (graded_quiz_id, user_id, access_code, wrong_count, updated_at)
     VALUES ($1, $2, $3, $4, $5)`,
    [input.gradedQuizId, input.userId, input.accessCode, wrongCount, input.at]
  )
  await db.query(
    `INSERT INTO graded_attempt_events (graded_quiz_id, user_id, attempt_id, kind, at, detail)
     VALUES ($1, $2, NULL, 'wrong_code', $3, $4)`,
    [input.gradedQuizId, input.userId, input.at, JSON.stringify({ typed: input.typed, count: wrongCount })]
  )
  return codeTries({ accessCode: input.accessCode, wrongCount }, input.accessCode)
}

/** Staff unlock: the count is gone. false when there was none. */
export async function clearCodeLockout(db: Queryable, gradedQuizId: number, userId: number): Promise<boolean> {
  const { rows } = await db.query(
    `DELETE FROM graded_code_lockouts WHERE graded_quiz_id = $1::int AND user_id = $2::int RETURNING user_id`,
    [gradedQuizId, userId]
  )
  return rows.length > 0
}
