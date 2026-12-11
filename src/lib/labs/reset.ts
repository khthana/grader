// Reset (ล้างการทดสอบ) a Lab (#207): every Lab Window unscheduled, every Lab
// Extension gone, every Lab Submission deleted with its runs, Lab Manual Scores
// and their history. The Lab, its Versions and their Fixtures results stay.
// A run the lab-worker holds when the reset lands stores nothing: its row is
// gone, so `finishRun` no longer holds it. Confirm rule: `lib/reset/confirm.ts`.
import type { Queryable } from "@/lib/db"
import type { ResetSummary } from "@/lib/reset/confirm"
import { namesOfUsers } from "@/lib/reset/students"

/**
 * What a reset would delete. Locks the Lab row (`FOR UPDATE`), so inside the
 * reset's transaction a release or a new submission cannot slip past the check.
 */
export async function labResetSummary(db: Queryable, labId: number): Promise<ResetSummary> {
  const { rows } = await db.query<{ title: string; released: boolean }>(
    `SELECT title, released_at IS NOT NULL AS released FROM labs WHERE id = $1::int FOR UPDATE`,
    [labId]
  )
  const submitted = await db.query<{ user_id: number }>(`SELECT user_id FROM lab_submissions WHERE lab_id = $1::int`, [labId])
  const students = await namesOfUsers(db, submitted.rows.map((r) => r.user_id))
  return { title: rows[0].title, released: rows[0].released, students }
}

/** Delete everything a reset clears; returns how many windows and Extensions were set. Run in the caller's transaction. */
export async function resetLab(db: Queryable, labId: number): Promise<{ windows: number; extensions: number }> {
  // Explicit, though each cascades from lab_submissions: what goes stays readable here.
  const ofLab = `submission_id IN (SELECT id FROM lab_submissions WHERE lab_id = $1::int)`
  await db.query(`DELETE FROM lab_runs WHERE ${ofLab}`, [labId])
  await db.query(`DELETE FROM lab_manual_score_history WHERE ${ofLab}`, [labId])
  await db.query(`DELETE FROM lab_manual_scores WHERE ${ofLab}`, [labId])
  await db.query(`DELETE FROM lab_submissions WHERE lab_id = $1::int`, [labId])
  const extensions = await db.query(`DELETE FROM lab_extensions WHERE lab_id = $1::int RETURNING user_id`, [labId])
  // A Team's Extension (#218) counts as one.
  const teamExtensions = await db.query(`DELETE FROM lab_team_extensions WHERE lab_id = $1::int RETURNING team_id`, [labId])
  const windows = await db.query(`DELETE FROM lab_windows WHERE lab_id = $1::int RETURNING group_key`, [labId])
  return { windows: windows.rows.length, extensions: extensions.rows.length + teamExtensions.rows.length }
}
