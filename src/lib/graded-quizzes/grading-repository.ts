// Automatic scores of Graded Attempts (ADR 0014, #140). An attempt is graded
// exactly once, by whichever request first finds it submitted — the Student's
// submit, or the first read after the deadline (theirs, or staff's) —
// claimed by `graded_at` inside one transaction so two requests never both
// write it. What an answer is worth is `scoring.ts`; nothing here takes a
// score from the client.
import { withTransaction, type Queryable } from "@/lib/db"
import { getCountedAttempt, listQuizCountedAttempts, sealIfTimedOut, type GradedAttempt } from "./attempt-repository"
import { getVersionContent, jsonColumn } from "./repository"
import { gradeAttempt, type QuestionScore, type ScoreDetail } from "./scoring"

interface ScoreRow {
  attempt_id: number
  question_id: string
  auto_points: number | string | null
  max_points: number | string
  detail: ScoreDetail | string
}

const toScore = (r: ScoreRow): QuestionScore => ({
  questionId: r.question_id,
  points: r.auto_points === null ? null : Number(r.auto_points),
  max: Number(r.max_points),
  detail: jsonColumn(r.detail),
})

/** Grade a submitted attempt if nobody has yet — in its own transaction (`withTransaction`). true when this call wrote its scores. */
async function gradeOnce(attempt: GradedAttempt, now: Date): Promise<boolean> {
  return withTransaction(async (tx) => {
    const { rows } = await tx.query(
      `UPDATE graded_attempts SET graded_at = $2
       WHERE id = $1::int AND graded_at IS NULL AND submitted_at IS NOT NULL RETURNING id`,
      [attempt.id, now]
    )
    if (rows.length === 0) return false
    const content = await getVersionContent(tx, attempt.versionId)
    if (!content) throw new Error(`Version ${attempt.versionId} has no content`)
    await tx.query(`DELETE FROM graded_attempt_scores WHERE attempt_id = $1::int`, [attempt.id])
    for (const s of gradeAttempt(content, attempt)) {
      await tx.query(
        `INSERT INTO graded_attempt_scores (attempt_id, question_id, version_id, auto_points, max_points, detail, scored_at)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)`,
        [attempt.id, s.questionId, attempt.versionId, s.points, s.max, JSON.stringify(s.detail), now]
      )
    }
    return true
  })
}

/**
 * Bring a stored attempt up to date at `now`: a timeout past the grace is
 * written down, and a submitted attempt not yet graded is graded. Idempotent —
 * every read of an attempt may call it.
 */
export async function settleAttempt(db: Queryable, attempt: GradedAttempt, now: Date): Promise<GradedAttempt> {
  const sealed = await sealIfTimedOut(db, attempt, now)
  if (sealed.submittedAt === null || sealed.gradedAt !== null) return sealed
  // Another request may have claimed it first — then its graded_at stands; read it back.
  if (await gradeOnce(sealed, now)) return { ...sealed, gradedAt: now }
  return (await getCountedAttempt(db, sealed.gradedQuizId, sealed.userId)) ?? sealed
}

/** Settle every counted attempt of a Graded Quiz — whenever staff read it, change its windows or release it. */
export async function settleQuiz(db: Queryable, gradedQuizId: number, now: Date): Promise<GradedAttempt[]> {
  const settled: GradedAttempt[] = []
  for (const a of await listQuizCountedAttempts(db, gradedQuizId)) settled.push(await settleAttempt(db, a, now))
  return settled
}

export async function listAttemptScores(db: Queryable, attemptId: number): Promise<QuestionScore[]> {
  const { rows } = await db.query<ScoreRow>(
    `SELECT attempt_id, question_id, auto_points, max_points, detail
     FROM graded_attempt_scores WHERE attempt_id = $1::int`,
    [attemptId]
  )
  return rows.map(toScore)
}

/** The scores of every counted attempt of a Graded Quiz, by attempt id. */
export async function listQuizScores(db: Queryable, gradedQuizId: number): Promise<Map<number, QuestionScore[]>> {
  const { rows } = await db.query<ScoreRow>(
    `SELECT s.attempt_id, s.question_id, s.auto_points, s.max_points, s.detail
     FROM graded_attempt_scores s JOIN graded_attempts a ON a.id = s.attempt_id
     WHERE a.graded_quiz_id = $1::int AND a.voided_at IS NULL`,
    [gradedQuizId]
  )
  const byAttempt = new Map<number, QuestionScore[]>()
  for (const r of rows) byAttempt.set(r.attempt_id, [...(byAttempt.get(r.attempt_id) ?? []), toScore(r)])
  return byAttempt
}
