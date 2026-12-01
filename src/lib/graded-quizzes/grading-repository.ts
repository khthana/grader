// Automatic scores of Graded Attempts (ADR 0014, #140). An attempt is graded
// exactly once, by whichever request first finds it submitted — the Student's
// submit, or the first read after the deadline (theirs, or staff's) —
// claimed by `graded_at` inside one transaction so two requests never both
// write it. What an answer is worth is `scoring.ts`; nothing here takes a
// score from the client. A re-import that changes only grading regrades every
// counted attempt onto the new Version (`regradeQuiz`, #144) — the scores it
// replaces go to `graded_score_history`; staff's overrides and reviews stay.
// An Extend (#143) reopens a graded attempt without deleting its rows; when it
// is graded again, staff's review / override of an answer the Student didn't
// change stands, and one of a changed answer goes to the history (#149).
import { withTransaction, type Queryable } from "@/lib/db"
import { getCountedAttempt, listQuizCountedAttempts, sealIfTimedOut, type GradedAttempt } from "./attempt-repository"
import { getVersionContent, jsonColumn } from "./repository"
import { keepsStaffScore } from "./exceptions"
import type { GradedAnswer } from "./answers"
import { canonicalJson } from "./shape"
import type { GradedQuizContent } from "./import"
import type { ScoreOverrideDraft } from "./override"
import { effectivePoints, gradeAttempt, type AnswerScore, type QuestionScore, type ScoreDetail, type ScoreOverride, type ScoreReview } from "./scoring"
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
  override_points: number | string | null
  override_reason: string
  overridden_by: number | null
  overrider_title: string | null
  overrider_name: string | null
  overridden_at: Date | string | null
}

/** A score row with its review, its override and the Full Names of who made them. */
const SCORE_SELECT = `SELECT s.attempt_id, s.question_id, s.auto_points, s.max_points, s.detail,
       s.review_points, s.review_rubric_ids, s.review_reason, s.review_comment, s.reviewed_by, s.reviewed_at,
       u.title_th AS reviewer_title, u.name AS reviewer_name,
       s.override_points, s.override_reason, s.overridden_by, s.overridden_at,
       o.title_th AS overrider_title, o.name AS overrider_name
     FROM graded_attempt_scores s LEFT JOIN users u ON u.id = s.reviewed_by LEFT JOIN users o ON o.id = s.overridden_by`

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

function toOverride(r: ScoreRow): ScoreOverride | null {
  if (r.overridden_at === null || r.override_points === null) return null
  return {
    points: Number(r.override_points),
    reason: r.override_reason,
    by: r.overridden_by === null ? null : { id: r.overridden_by, name: fullName({ title: r.overrider_title, name: r.overrider_name ?? "" }) },
    at: new Date(r.overridden_at).toISOString(),
  }
}

const numberOrNull = (v: number | string | null) => (v === null ? null : Number(v))

function toScore(r: ScoreRow): QuestionScore {
  const review = toReview(r)
  const override = toOverride(r)
  const auto = numberOrNull(r.auto_points)
  const max = Number(r.max_points)
  const points = effectivePoints(auto, review, override)
  return {
    questionId: r.question_id,
    // A regrade (#144) may lower a question's points below an earlier override / review — never above the max.
    points: points === null ? null : Math.min(points, max),
    max,
    detail: jsonColumn(r.detail),
    review,
    override,
    auto,
  }
}

type AutoScore = AnswerScore & { questionId: string }
/** The answer a score row is scored from, as stored (JSON null = unanswered). */
const answerJson = (answer: GradedAnswer | undefined) => JSON.stringify(answer ?? null)
/** `graded_answer` read as `::text` — a JSONB string scalar would read back indistinguishable from unparsed text. */
const parseGradedAnswer = (text: string | null) => (text === null ? null : (JSON.parse(text) as GradedAnswer | null))

/** Write one question's automatic score for an attempt on a Version. */
async function insertScore(db: Queryable, attemptId: number, versionId: number, s: AutoScore, answer: GradedAnswer | undefined, now: Date) {
  await db.query(
    `INSERT INTO graded_attempt_scores (attempt_id, question_id, version_id, auto_points, max_points, detail, scored_at, graded_answer)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8::jsonb)`,
    [attemptId, s.questionId, versionId, s.points, s.max, JSON.stringify(s.detail), now, answerJson(answer)]
  )
}

/** A stored score row as grading again (#144 regrade, #149 Extend) compares and replaces it. */
interface StoredScoreRow {
  question_id: string
  version_id: number
  auto_points: number | string | null
  max_points: number | string
  detail: ScoreDetail | string
  graded_answer: string | null
  review_points: number | string | null
  review_rubric_ids: string[] | string
  review_reason: string
  review_comment: string
  reviewed_by: number | null
  reviewed_at: Date | string | null
  override_points: number | string | null
  override_reason: string
  overridden_by: number | null
  overridden_at: Date | string | null
}

async function storedScores(tx: Queryable, attemptId: number): Promise<Map<string, StoredScoreRow>> {
  const { rows } = await tx.query<StoredScoreRow>(
    `SELECT question_id, version_id, auto_points, max_points, detail, graded_answer::text AS graded_answer,
       review_points, review_rubric_ids, review_reason, review_comment, reviewed_by, reviewed_at,
       override_points, override_reason, overridden_by, overridden_at
     FROM graded_attempt_scores WHERE attempt_id = $1::int`,
    [attemptId]
  )
  return new Map(rows.map((r) => [r.question_id, r]))
}

/** The automatic score, its points or its detail differ from the stored row's. */
const autoScoreChanged = (old: StoredScoreRow, s: AutoScore) =>
  numberOrNull(old.auto_points) !== s.points ||
  Number(old.max_points) !== s.max ||
  canonicalJson(jsonColumn(old.detail)) !== canonicalJson(s.detail)

const hasStaffScore = (old: StoredScoreRow) => old.reviewed_at !== null || old.overridden_at !== null

export type ScoreHistoryCause = "regrade" | "extend"

/**
 * Keep what is about to be replaced on a score row: its automatic score
 * (`regrade`), plus — when an Extend clears them (`extend`) — staff's review
 * and override as they were.
 */
async function insertHistory(
  tx: Queryable,
  attemptId: number,
  old: StoredScoreRow,
  change: { cause: ScoreHistoryCause; by: number | null; now: Date }
) {
  const staff = change.cause === "extend"
  const review = staff && old.reviewed_at !== null
  const override = staff && old.overridden_at !== null
  await tx.query(
    `INSERT INTO graded_score_history
       (attempt_id, question_id, version_id, auto_points, max_points, detail, replaced_at, replaced_by, cause,
        review_points, review_rubric_ids, review_reason, review_comment, reviewed_by,
        override_points, override_reason, overridden_by)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10, $11::jsonb, $12, $13, $14, $15, $16, $17)`,
    [
      attemptId,
      old.question_id,
      old.version_id,
      numberOrNull(old.auto_points),
      Number(old.max_points),
      JSON.stringify(jsonColumn(old.detail)),
      change.now,
      change.by,
      change.cause,
      review ? numberOrNull(old.review_points) : null,
      JSON.stringify(review ? jsonColumn(old.review_rubric_ids) : []),
      review ? old.review_reason : "",
      review ? old.review_comment : "",
      review ? old.reviewed_by : null,
      override ? numberOrNull(old.override_points) : null,
      override ? old.override_reason : "",
      override ? old.overridden_by : null,
    ]
  )
}

const CLEAR_STAFF_SCORE = `review_points = NULL, review_rubric_ids = '[]'::jsonb, review_reason = '', review_comment = '',
  reviewed_by = NULL, reviewed_at = NULL, override_points = NULL, override_reason = '', overridden_by = NULL, overridden_at = NULL`

/**
 * A stored row takes a new automatic score on `versionId`, scored from
 * `answer` (null = unanswered); `clearStaff` also drops staff's review / override.
 */
async function updateScore(
  tx: Queryable,
  attemptId: number,
  versionId: number,
  s: AutoScore,
  change: { answer: GradedAnswer | undefined; clearStaff: boolean; now: Date }
) {
  await tx.query(
    `UPDATE graded_attempt_scores
     SET version_id = $3::int, auto_points = $4, max_points = $5, detail = $6::jsonb, scored_at = $7, graded_answer = $8::jsonb
       ${change.clearStaff ? `, ${CLEAR_STAFF_SCORE}` : ""}
     WHERE attempt_id = $1::int AND question_id = $2`,
    [attemptId, s.questionId, versionId, s.points, s.max, JSON.stringify(s.detail), change.now, answerJson(change.answer)]
  )
}

/**
 * Write a graded attempt's scores over the rows already there (an Extended
 * one keeps them — #149): a new question is inserted; a stored row takes the
 * new automatic score and keeps staff's review / override only while the
 * answer is the one it was scored from (`keepsStaffScore`) — otherwise they
 * are cleared and go to the history (`extend`, by whoever extended it). A row
 * a regrade moved onto a new Version meanwhile (#144 skips a reopened attempt)
 * keeps its replaced automatic score in the history too (`regrade`).
 */
async function writeScores(tx: Queryable, attempt: GradedAttempt, versionId: number, scores: AutoScore[], extendedBy: number | null, now: Date) {
  const stored = await storedScores(tx, attempt.id)
  for (const s of scores) {
    const answer = attempt.answers[s.questionId]
    const old = stored.get(s.questionId)
    stored.delete(s.questionId)
    if (!old) {
      await insertScore(tx, attempt.id, versionId, s, answer, now)
      continue
    }
    const clearStaff = hasStaffScore(old) && !keepsStaffScore(parseGradedAnswer(old.graded_answer), answer)
    if (clearStaff) await insertHistory(tx, attempt.id, old, { cause: "extend", by: extendedBy, now })
    else if (old.version_id !== versionId && autoScoreChanged(old, s)) {
      await insertHistory(tx, attempt.id, old, { cause: "regrade", by: null, now })
    }
    await updateScore(tx, attempt.id, versionId, s, { answer, clearStaff, now })
  }
  // A question the Version no longer has — a shape change can't reach a locked quiz, so this is only defensive.
  for (const qid of stored.keys()) {
    await tx.query(`DELETE FROM graded_attempt_scores WHERE attempt_id = $1::int AND question_id = $2`, [attempt.id, qid])
  }
}

/** Grade a submitted attempt if nobody has yet — in its own transaction (`withTransaction`). true when this call wrote its scores. */
async function gradeOnce(attempt: GradedAttempt, now: Date): Promise<boolean> {
  return withTransaction(async (tx) => {
    // The Version as stored now — a regrade (#144) may have moved the attempt onto a newer one.
    const { rows } = await tx.query<{ version_id: number; extended_by: number | null }>(
      `UPDATE graded_attempts SET graded_at = $2
       WHERE id = $1::int AND graded_at IS NULL AND submitted_at IS NOT NULL RETURNING version_id, extended_by`,
      [attempt.id, now]
    )
    if (rows.length === 0) return false
    const versionId = rows[0].version_id
    const content = await getVersionContent(tx, versionId)
    if (!content) throw new Error(`Version ${versionId} has no content`)
    await writeScores(tx, attempt, versionId, gradeAttempt(content, attempt), rows[0].extended_by, now)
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

/** An attempt's scores — none while it is not graded (an Extended one keeps its rows unread until it is — #149). */
export async function listAttemptScores(db: Queryable, attemptId: number): Promise<QuestionScore[]> {
  const { rows } = await db.query<ScoreRow>(
    `${SCORE_SELECT} JOIN graded_attempts a ON a.id = s.attempt_id WHERE s.attempt_id = $1::int AND a.graded_at IS NOT NULL`,
    [attemptId]
  )
  return rows.map(toScore)
}

/** The scores of every counted, graded attempt of a Graded Quiz, by attempt id. */
export async function listQuizScores(db: Queryable, gradedQuizId: number): Promise<Map<number, QuestionScore[]>> {
  const { rows } = await db.query<ScoreRow>(
    `${SCORE_SELECT} JOIN graded_attempts a ON a.id = s.attempt_id
     WHERE a.graded_quiz_id = $1::int AND a.voided_at IS NULL AND a.graded_at IS NOT NULL`,
    [gradedQuizId]
  )
  const byAttempt = new Map<number, QuestionScore[]>()
  for (const r of rows) byAttempt.set(r.attempt_id, [...(byAttempt.get(r.attempt_id) ?? []), toScore(r)])
  return byAttempt
}

/** Staff write onto a graded attempt only — never one an Extend reopened meanwhile (#149). */
const GRADED_ONLY = "AND attempt_id IN (SELECT id FROM graded_attempts WHERE id = $1::int AND graded_at IS NOT NULL)"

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
     WHERE attempt_id = $1::int AND question_id = $2 ${GRADED_ONLY} RETURNING attempt_id`,
    [at.attemptId, at.questionId, review.points, JSON.stringify(review.rubricIds), review.reason, review.comment, reviewerId, now]
  )
  return rows.length > 0
}

/**
 * Staff's override of one automatically scored answer (#144) — its points
 * count from then on, over the automatic score, through every regrade; null
 * clears it. false when the attempt has no score row for that question.
 */
export async function saveScoreOverride(
  db: Queryable,
  at: { attemptId: number; questionId: string },
  override: ScoreOverrideDraft | null,
  byId: number,
  now: Date
): Promise<boolean> {
  const { rows } = await db.query(
    `UPDATE graded_attempt_scores
     SET override_points = $3, override_reason = $4, overridden_by = $5, overridden_at = $6
     WHERE attempt_id = $1::int AND question_id = $2 ${GRADED_ONLY} RETURNING attempt_id`,
    override
      ? [at.attemptId, at.questionId, override.points, override.reason, byId, now]
      : [at.attemptId, at.questionId, null, "", null, null]
  )
  return rows.length > 0
}

/** JSON with object keys sorted — JSONB hands keys back in its own order. */

export interface RegradeChange {
  attemptId: number
  userId: number
  questionId: string
  from: number | null
  to: number | null
}

export interface RegradeReport {
  /** Graded counted attempts scored again. */
  attempts: number
  /** Automatic scores (or a question's points) that changed. */
  changes: RegradeChange[]
}

/**
 * Regrade (#144): every counted attempt moves onto the new Version (one still
 * running is graded on it when it ends) and every graded one is scored again.
 * Only a question whose automatic score, points or detail changed is written
 * — the score it replaces goes to `graded_score_history`; staff's override and
 * review on the row are never touched. Run inside the transaction that saves
 * the Version.
 */
export async function regradeQuiz(
  tx: Queryable,
  gradedQuizId: number,
  version: { id: number; content: GradedQuizContent },
  byId: number,
  now: Date
): Promise<RegradeReport> {
  await tx.query(`UPDATE graded_attempts SET version_id = $2::int WHERE graded_quiz_id = $1::int AND voided_at IS NULL`, [
    gradedQuizId,
    version.id,
  ])
  const graded = (await listQuizCountedAttempts(tx, gradedQuizId)).filter((a) => a.gradedAt !== null)
  const changes: RegradeChange[] = []
  for (const attempt of graded) {
    const stored = await storedScores(tx, attempt.id)
    for (const s of gradeAttempt(version.content, attempt)) {
      const old = stored.get(s.questionId)
      if (!old) {
        await insertScore(tx, attempt.id, version.id, s, attempt.answers[s.questionId], now)
        continue
      }
      if (!autoScoreChanged(old, s)) {
        await tx.query(`UPDATE graded_attempt_scores SET version_id = $3::int WHERE attempt_id = $1::int AND question_id = $2`, [
          attempt.id,
          s.questionId,
          version.id,
        ])
        continue
      }
      await insertHistory(tx, attempt.id, old, { cause: "regrade", by: byId, now })
      await updateScore(tx, attempt.id, version.id, s, { answer: attempt.answers[s.questionId], clearStaff: false, now })
      const before = numberOrNull(old.auto_points)
      if (before !== s.points || Number(old.max_points) !== s.max) {
        changes.push({ attemptId: attempt.id, userId: attempt.userId, questionId: s.questionId, from: before, to: s.points })
      }
    }
  }
  return { attempts: graded.length, changes }
}

export interface ScoreHistoryEntry {
  questionId: string
  /** `regrade` — a new Version replaced the automatic score (#144); `extend` — the Student changed the answer after an Extend, clearing staff's review / override (#149). */
  cause: ScoreHistoryCause
  versionNo: number
  /** The automatic score replaced. */
  points: number | null
  max: number
  /** The review / override an Extend cleared, with who made it (null for a regrade, which keeps them). */
  review: { points: number; rubricIds: string[]; reason: string; comment: string; by: string | null } | null
  override: { points: number; reason: string; by: string | null } | null
  replacedAt: string
}

/** What regrades and Extends replaced for one attempt, oldest first (#144, #149). */
export async function listScoreHistory(db: Queryable, attemptId: number): Promise<ScoreHistoryEntry[]> {
  const { rows } = await db.query<{
    question_id: string
    cause: ScoreHistoryCause
    version_no: number
    auto_points: number | string | null
    max_points: number | string
    review_points: number | string | null
    review_rubric_ids: string[] | string
    review_reason: string
    review_comment: string
    reviewer_title: string | null
    reviewer_name: string | null
    override_points: number | string | null
    override_reason: string
    overrider_title: string | null
    overrider_name: string | null
    replaced_at: Date | string
  }>(
    `SELECT h.question_id, h.cause, v.version_no, h.auto_points, h.max_points, h.review_points, h.review_rubric_ids,
       h.review_reason, h.review_comment, u.title_th AS reviewer_title, u.name AS reviewer_name,
       h.override_points, h.override_reason, o.title_th AS overrider_title, o.name AS overrider_name, h.replaced_at
     FROM graded_score_history h JOIN graded_quiz_versions v ON v.id = h.version_id
       LEFT JOIN users u ON u.id = h.reviewed_by LEFT JOIN users o ON o.id = h.overridden_by
     WHERE h.attempt_id = $1::int ORDER BY h.id`,
    [attemptId]
  )
  const who = (title: string | null, name: string | null) => (name === null ? null : fullName({ title, name }))
  return rows.map((r) => ({
    questionId: r.question_id,
    cause: r.cause,
    versionNo: r.version_no,
    points: numberOrNull(r.auto_points),
    max: Number(r.max_points),
    review:
      r.review_points === null
        ? null
        : {
            points: Number(r.review_points),
            rubricIds: jsonColumn(r.review_rubric_ids),
            reason: r.review_reason,
            comment: r.review_comment,
            by: who(r.reviewer_title, r.reviewer_name),
          },
    override:
      r.override_points === null
        ? null
        : { points: Number(r.override_points), reason: r.override_reason, by: who(r.overrider_title, r.overrider_name) },
    replacedAt: new Date(r.replaced_at).toISOString(),
  }))
}
