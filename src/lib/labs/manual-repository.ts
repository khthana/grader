// Storage of Lab Manual Scores (#162): `lab_manual_scores` (one row per
// submission × rubric item) and `lab_submissions.manual_comment`. The rule for
// what may be stored is `manual.ts`; callers find the submission for the course
// first (through its Lab) and pass its id.
import type { Queryable } from "@/lib/db"
import type { ManualScores } from "./manual"

export interface ManualReview {
  scores: ManualScores
  comment: string
  /** Who gave each item's points, when, and whether as "ให้คะแนนผู้สอนเต็ม". */
  given: Record<string, { by: number | null; at: string; bulk: boolean }>
}

const EMPTY = (): ManualReview => ({ scores: {}, comment: "", given: {} })

/** Each submission's manual review, by submission id (every id present — empty when none). */
export async function listManualReviews(db: Queryable, submissionIds: number[]): Promise<Map<number, ManualReview>> {
  const out = new Map(submissionIds.map((id) => [id, EMPTY()]))
  if (submissionIds.length === 0) return out
  const { rows } = await db.query<{
    submission_id: number
    rubric_id: string
    points: string | number
    graded_by: number | null
    graded_at: Date | string
    bulk: boolean
  }>(
    `SELECT submission_id, rubric_id, points, graded_by, graded_at, bulk
     FROM lab_manual_scores WHERE submission_id = ANY($1::int[])`,
    [submissionIds]
  )
  for (const r of rows) {
    const review = out.get(r.submission_id)!
    review.scores[r.rubric_id] = Number(r.points)
    review.given[r.rubric_id] = { by: r.graded_by, at: new Date(r.graded_at).toISOString(), bulk: r.bulk }
  }
  // `IN ($1, …)` rather than `= ANY($1)`: pg-mem matches nothing with ANY on a primary key.
  const list = submissionIds.map((_, i) => `$${i + 1}::int`).join(", ")
  const comments = await db.query<{ id: number; manual_comment: string }>(
    `SELECT id, manual_comment FROM lab_submissions WHERE id IN (${list})`,
    submissionIds
  )
  for (const c of comments.rows) out.get(c.id)!.comment = c.manual_comment
  return out
}

/**
 * Sets the items in `scores` (others keep theirs) and the comment when given,
 * stamped with who and when. Delete + insert per item (pg-mem's ON CONFLICT is weak).
 */
export async function saveManualScores(
  db: Queryable,
  submissionId: number,
  change: { scores: ManualScores; comment?: string },
  by: { actorId: number; now: Date; bulk?: boolean }
): Promise<void> {
  for (const [rubricId, points] of Object.entries(change.scores)) {
    await db.query(`DELETE FROM lab_manual_scores WHERE submission_id = $1 AND rubric_id = $2`, [submissionId, rubricId])
    await db.query(
      `INSERT INTO lab_manual_scores (submission_id, rubric_id, points, graded_by, graded_at, bulk)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [submissionId, rubricId, points, by.actorId, by.now, by.bulk ?? false]
    )
  }
  if (change.comment !== undefined) {
    await db.query(`UPDATE lab_submissions SET manual_comment = $1 WHERE id = $2`, [change.comment, submissionId])
  }
}

/** A manual score a new Lab Version cleared (#165) — shown on the manager's review page. */
export interface ManualHistoryEntry {
  rubricId: string
  points: number
  /** Who had given it; null when that account is gone. */
  byName: string | null
  givenAt: string
  bulk: boolean
  /** The Version that cleared it. */
  versionNo: number
  reason: string
  movedAt: string
}

/**
 * Clears one item's manual score from a submission into history, with who gave
 * it and why a new Version couldn't keep it (`manual.ts#carryManualScores`).
 */
export async function moveManualScoreToHistory(
  db: Queryable,
  submissionId: number,
  moved: { rubricId: string; points: number; reason: string },
  given: ManualReview["given"][string],
  ctx: { versionNo: number; now: Date }
): Promise<void> {
  await db.query(
    `INSERT INTO lab_manual_score_history
       (submission_id, rubric_id, points, graded_by, graded_at, bulk, version_no, reason, moved_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [submissionId, moved.rubricId, moved.points, given.by, given.at, given.bulk, ctx.versionNo, moved.reason, ctx.now]
  )
  await db.query(`DELETE FROM lab_manual_scores WHERE submission_id = $1 AND rubric_id = $2`, [submissionId, moved.rubricId])
}

/** One submission's cleared manual scores, oldest first. */
export async function listManualHistory(db: Queryable, submissionId: number): Promise<ManualHistoryEntry[]> {
  const { rows } = await db.query<{
    rubric_id: string
    points: string | number
    name: string | null
    graded_at: Date | string
    bulk: boolean
    version_no: number
    reason: string
    moved_at: Date | string
  }>(
    `SELECT h.rubric_id, h.points, u.name, h.graded_at, h.bulk, h.version_no, h.reason, h.moved_at
     FROM lab_manual_score_history h LEFT JOIN users u ON u.id = h.graded_by
     WHERE h.submission_id = $1 ORDER BY h.id`,
    [submissionId]
  )
  return rows.map((r) => ({
    rubricId: r.rubric_id,
    points: Number(r.points),
    byName: r.name,
    givenAt: new Date(r.graded_at).toISOString(),
    bulk: r.bulk,
    versionNo: r.version_no,
    reason: r.reason,
    movedAt: new Date(r.moved_at).toISOString(),
  }))
}
