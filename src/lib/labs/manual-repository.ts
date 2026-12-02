// Storage of Lab Manual Scores (#162): `lab_manual_scores` (one row per
// submission × rubric item) and `lab_submissions.manual_comment`. The rule for
// what may be stored is `manual.ts`; callers find the submission for the course
// first (through its Lab) and pass its id.
import type { Queryable } from "@/lib/db"
import type { ManualScores } from "./manual"

export interface ManualReview {
  scores: ManualScores
  comment: string
  /** Who gave each item's points, when, and whether as "ให้ manual เต็ม". */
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
