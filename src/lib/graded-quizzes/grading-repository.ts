// Automatic scores of Graded Attempts (ADR 0014, #140). An attempt is graded
// exactly once, by whichever request first finds it submitted — the Student's
// submit, or the first read after the deadline (theirs, or staff's) —
// claimed by `graded_at` inside one transaction so two requests never both
// write it. What an answer is worth is `scoring.ts`; nothing here takes a
// score from the client.
import { withTransaction, type Queryable } from "@/lib/db"
import { getCountedAttempt, listQuizCountedAttempts, sealIfTimedOut, type GradedAttempt } from "./attempt-repository"
import { getVersionContent, jsonColumn } from "./repository"
import { effectivePoints, gradeAttempt, type QuestionScore, type ScoreDetail, type ScoreReview } from "./scoring"
import type { ShortReviewDraft } from "./rubric"
import { fullName } from "@/lib/users/name"

interface ScoreRow {
  attempt_id: number
  question_id: string
  auto_points: number | string | null
  max_points: number | string
  detail: ScoreDetail | string
  review_points: number | string | null
  review_rubric_ids: string[] | string
  review_reason: string
  review_comment: string
  reviewed_by: number | null
  reviewer_title: string | null
  reviewer_name: string | null
  reviewed_at: Date | string | null
}

/** A score row with its review and the reviewer's Full Name. */
const SCORE_SELECT = `SELECT s.attempt_id, s.question_id, s.auto_points, s.max_points, s.detail,
       s.review_points, s.review_rubric_ids, s.review_reason, s.review_comment, s.reviewed_by, s.reviewed_at,
       u.title_th AS reviewer_title, u.name AS reviewer_name
     FROM graded_attempt_scores s LEFT JOIN users u ON u.id = s.reviewed_by`

function toReview(r: ScoreRow): ScoreReview | null {
  if (r.reviewed_at === null || r.review_points === null) return null
  return {
    rubricIds: jsonColumn(r.review_rubric_ids),
    points: Number(r.review_points),
    reason: r.review_reason,
    comment: r.review_comment,
    reviewer:
      r.reviewed_by === null ? null : { id: r.reviewed_by, name: fullName({ title: r.reviewer_title, name: r.reviewer_name ?? "" }) },
    reviewedAt: new Date(r.reviewed_at).toISOString(),
  }
}

function toScore(r: ScoreRow): QuestionScore {
  const review = toReview(r)
  return {
    questionId: r.question_id,
    points: effectivePoints(r.auto_points === null ? null : Number(r.auto_points), review),
    max: Number(r.max_points),
    detail: jsonColumn(r.detail),
    review,
  }
}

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
  const { rows } = await db.query<ScoreRow>(`${SCORE_SELECT} WHERE s.attempt_id = $1::int`, [attemptId])
  return rows.map(toScore)
}

/** The scores of every counted attempt of a Graded Quiz, by attempt id. */
export async function listQuizScores(db: Queryable, gradedQuizId: number): Promise<Map<number, QuestionScore[]>> {
  const { rows } = await db.query<ScoreRow>(
    `${SCORE_SELECT} JOIN graded_attempts a ON a.id = s.attempt_id
     WHERE a.graded_quiz_id = $1::int AND a.voided_at IS NULL`,
    [gradedQuizId]
  )
  const byAttempt = new Map<number, QuestionScore[]>()
  for (const r of rows) byAttempt.set(r.attempt_id, [...(byAttempt.get(r.attempt_id) ?? []), toScore(r)])
  return byAttempt
}

/**
 * Record staff's review of one short answer (#142) — its points are the
 * question's score from then on. Reviewing again replaces it. false when the
 * attempt has no score row for that question (not graded yet).
 */
export async function saveShortReview(
  db: Queryable,
  at: { attemptId: number; questionId: string },
  review: ShortReviewDraft,
  reviewerId: number,
  now: Date
): Promise<boolean> {
  const { rows } = await db.query(
    `UPDATE graded_attempt_scores
     SET review_points = $3, review_rubric_ids = $4::jsonb, review_reason = $5, review_comment = $6,
         reviewed_by = $7, reviewed_at = $8
     WHERE attempt_id = $1::int AND question_id = $2 RETURNING attempt_id`,
    [at.attemptId, at.questionId, review.points, JSON.stringify(review.rubricIds), review.reason, review.comment, reviewerId, now]
  )
  return rows.length > 0
}
