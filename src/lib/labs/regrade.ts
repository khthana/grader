// Regrade onto a new Lab Version (#165, CONTEXT "Lab Version", "Lab Manual
// Score"): once a newer Version's Fixtures pass it becomes current and every
// Counted Lab Submission is checked again on it, at the queue's lowest priority.
// A submission keeps its old Version, result and manual scores until its
// regrade finishes; then it moves onto the new Version in one step, and each
// manual score its rubric item can't keep (`manual.ts#carryManualScores`) goes
// to history — that item is waiting to be scored again. The queue runs these
// inside one transaction with the run's claim (`queue.ts`).
import type { Queryable } from "@/lib/db"
import type { LabCheck } from "./check"
import { carryManualScores } from "./manual"
import { listManualReviews, moveManualScoreToHistory } from "./manual-repository"
import { getVersionPack } from "./repository"
import { enqueueRun } from "./runs"
import { countedSubmissionIds, listCountedSubmissions } from "./submissions"

/**
 * Queues a regrade of every Counted Lab Submission of the Lab onto `versionId`.
 * A regrade still waiting for an older Version is superseded first. Returns
 * how many were queued.
 */
export async function enqueueRegrades(db: Queryable, labId: number, versionId: number, now: Date): Promise<number> {
  await db.query(
    `UPDATE lab_runs SET status = 'superseded', finished_at = $2
     WHERE kind = 'regrade' AND status = 'queued'
       AND submission_id IN (SELECT id FROM lab_submissions WHERE lab_id = $1)`,
    [labId, now]
  )
  // A Team's send counts for each member, and is regraded once.
  const ids = countedSubmissionIds(await listCountedSubmissions(db, labId))
  for (const id of ids) await enqueueRun(db, { kind: "regrade", labVersionId: versionId, submissionId: id }, now)
  return ids.length
}

/** The submission's Version and its Lab's current one; null when the submission is gone. */
async function versions(db: Queryable, submissionId: number) {
  const { rows } = await db.query<{ lab_version_id: number; current_version_id: number | null }>(
    `SELECT s.lab_version_id, l.current_version_id FROM lab_submissions s JOIN labs l ON l.id = s.lab_id WHERE s.id = $1`,
    [submissionId]
  )
  return rows[0] ? { own: rows[0].lab_version_id, current: rows[0].current_version_id } : null
}

/**
 * A submission checked on a Version that is no longer current — it was sent
 * just as a newer Version took over, after the regrades were queued — gets a
 * regrade of its own onto the current one, so the whole class ends on it.
 */
export async function regradeIfBehind(db: Queryable, submissionId: number, now: Date): Promise<boolean> {
  const v = await versions(db, submissionId)
  if (!v || v.current === null || v.own === v.current) return false
  const waiting = await db.query(
    `SELECT id FROM lab_runs WHERE submission_id = $1 AND kind = 'regrade' AND lab_version_id = $2 AND status IN ('queued', 'running')`,
    [submissionId, v.current]
  )
  if (waiting.rows.length) return false
  await enqueueRun(db, { kind: "regrade", labVersionId: v.current, submissionId }, now)
  return true
}

/**
 * Moves a submission onto the Version it was regraded on: the new result (with
 * its Runner Identity) and logs, and its manual scores carried over — those it
 * can't keep go to history with the reason. Nothing happens when that Version
 * is no longer the Lab's current one (a newer one took over meanwhile — its own
 * regrade follows). False when nothing was applied.
 */
export async function applyRegrade(
  db: Queryable,
  submissionId: number,
  versionId: number,
  check: LabCheck,
  now: Date
): Promise<boolean> {
  const v = await versions(db, submissionId)
  if (!v || v.current !== versionId) return false
  const [from, to] = [await getVersionPack(db, v.own), await getVersionPack(db, versionId)]
  if (!from || !to) throw new Error("ไม่พบ Lab Version นี้แล้ว")

  const review = (await listManualReviews(db, [submissionId])).get(submissionId)!
  const { moved } = carryManualScores(from.pack, to.pack, review.scores)
  for (const m of moved) {
    await moveManualScoreToHistory(db, submissionId, m, review.given[m.rubricId], { versionNo: to.versionNo, now })
  }
  await db.query(
    // A GitHub send keeps the new Version's required files for the reviewer (#215).
    `UPDATE lab_submissions SET lab_version_id = $2, result = $3, logs = $4, error = NULL, checked_at = $5,
       files = COALESCE($6, files) WHERE id = $1`,
    [submissionId, versionId, JSON.stringify(check.result), JSON.stringify(check.logs), now, check.files ? JSON.stringify(check.files) : null]
  )
  return true
}
