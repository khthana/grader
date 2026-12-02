// Make-up Sitting storage (#143). What a Make-up takes and when its code is
// drawn is `exceptions.ts`; this only reads and writes the rows.
import type { Queryable } from "@/lib/db"
import { fullName } from "@/lib/users/name"
import type { Makeup } from "./exceptions"

export interface StoredMakeup extends Makeup {
  userId: number
}

/** A Make-up with the Student's Full Name — what staff are warned about before releasing. */
export interface NamedMakeup extends StoredMakeup {
  name: string
}

interface MakeupRow {
  graded_quiz_id: number
  user_id: number
  opens_at: Date | string
  closes_at: Date | string
  access_code: string
  reason: string
}

const toMakeup = (r: MakeupRow): StoredMakeup => ({
  userId: r.user_id,
  opensAt: new Date(r.opens_at),
  closesAt: new Date(r.closes_at),
  accessCode: r.access_code,
  reason: r.reason,
})

const COLS = "graded_quiz_id, user_id, opens_at, closes_at, access_code, reason"

export async function getMakeup(db: Queryable, gradedQuizId: number, userId: number): Promise<StoredMakeup | null> {
  const { rows } = await db.query<MakeupRow>(
    `SELECT ${COLS} FROM graded_quiz_makeups WHERE graded_quiz_id = $1::int AND user_id = $2::int`,
    [gradedQuizId, userId]
  )
  return rows.length === 0 ? null : toMakeup(rows[0])
}

/** Every Make-up of one Graded Quiz, with each Student's Full Name. */
export async function listMakeups(db: Queryable, gradedQuizId: number): Promise<NamedMakeup[]> {
  const { rows } = await db.query<MakeupRow & { title_th: string | null; name: string }>(
    `SELECT m.graded_quiz_id, m.user_id, m.opens_at, m.closes_at, m.access_code, m.reason, u.title_th, u.name
     FROM graded_quiz_makeups m JOIN users u ON u.id = m.user_id
     WHERE m.graded_quiz_id = $1::int`,
    [gradedQuizId]
  )
  return rows.map((r) => ({ ...toMakeup(r), name: fullName({ title: r.title_th, name: r.name }) }))
}

/** One Student's Make-up of each quiz among `quizIds`, by quiz id. */
export async function listStudentMakeups(db: Queryable, quizIds: number[], userId: number): Promise<Map<number, StoredMakeup>> {
  const byQuiz = new Map<number, StoredMakeup>()
  if (quizIds.length === 0) return byQuiz
  const { rows } = await db.query<MakeupRow>(
    `SELECT ${COLS} FROM graded_quiz_makeups WHERE graded_quiz_id = ANY($1::int[]) AND user_id = $2::int`,
    [quizIds, userId]
  )
  for (const r of rows) byQuiz.set(r.graded_quiz_id, toMakeup(r))
  return byQuiz
}

/** Grant or replace a Student's Make-up (delete + insert — no upsert, for pg-mem). */
export async function saveMakeup(
  db: Queryable,
  gradedQuizId: number,
  userId: number,
  makeup: Makeup,
  grant: { by: number; at: Date }
): Promise<void> {
  // Keeps the opening a changed-toolchain start was logged for (#181) — see saveSittingWindows.
  const { rows } = await db.query<{ toolchain_logged_for: Date | null }>(
    `DELETE FROM graded_quiz_makeups WHERE graded_quiz_id = $1::int AND user_id = $2::int RETURNING toolchain_logged_for`,
    [gradedQuizId, userId]
  )
  await db.query(
    `INSERT INTO graded_quiz_makeups
       (graded_quiz_id, user_id, opens_at, closes_at, access_code, reason, granted_by, granted_at, toolchain_logged_for)
     VALUES ($1::int, $2::int, $3, $4, $5, $6, $7, $8, $9)`,
    [
      gradedQuizId,
      userId,
      makeup.opensAt,
      makeup.closesAt,
      makeup.accessCode,
      makeup.reason,
      grant.by,
      grant.at,
      rows[0]?.toolchain_logged_for ?? null,
    ]
  )
}
