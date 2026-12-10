// The Lab queue table (ADR 0017, #160): what goes in, how a run is claimed once,
// how it ends. What a run *does* is `queue.ts#processNextRun`.
//
// Claim-once is the `gradeOnce` pattern (`UPDATE … WHERE status = 'queued' …
// RETURNING`, no SKIP LOCKED): two workers asking at once never both get a run.
// Every claim bumps `tries`; a run is finished or put back only by the claim
// that holds it (same `tries`), so a worker whose run was taken back as stuck
// can't overwrite the newer claim's result.

import type { Queryable } from "@/lib/db"

export type RunKind = "fixtures" | "submission" | "regrade"

/** Lower runs first: Fixtures > Student submissions > regrade. */
export const RUN_PRIORITY: Record<RunKind, number> = { fixtures: 0, submission: 1, regrade: 2 }

/**
 * A run still `running` this long after its claim is taken back into the queue
 * (its worker died). Longer than a Fixtures run's Runner requests can take.
 */
export const STUCK_AFTER_MS = 30 * 60_000

export interface ClaimedRun {
  id: number
  kind: RunKind
  labVersionId: number
  /** The Lab Submission a submission / regrade run checks; null for Fixtures. */
  submissionId: number | null
  /** This claim's number — finishing needs it. */
  tries: number
}

export async function enqueueRun(
  db: Queryable,
  run: { kind: RunKind; labVersionId: number; submissionId?: number },
  now: Date
): Promise<number> {
  const { rows } = await db.query<{ id: number }>(
    `INSERT INTO lab_runs (kind, priority, lab_version_id, submission_id, queued_at) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [run.kind, RUN_PRIORITY[run.kind], run.labVersionId, run.submissionId ?? null, now]
  )
  return rows[0].id
}

/**
 * Queues a new Lab Submission. The earlier one still waiting in the queue —
 * the same Team's send (#215), or the same Student's upload — is superseded — never checked — and the new one takes
 * its place in the queue (its `queued_at`); one already running is left to
 * finish and the new one queues behind everyone. Run inside the submit's
 * transaction.
 */
export async function enqueueSubmissionRun(
  db: Queryable,
  run: {
    labId: number
    supersedes: { teamId: number } | { userId: number }
    labVersionId: number
    submissionId: number
  },
  now: Date
): Promise<number> {
  // By Team, not by member: a Student who moved Teams never cancels their old Team's waiting send.
  const byTeam = "teamId" in run.supersedes
  const same = byTeam ? "s.team_id = $3::int" : "s.user_id = $3::int AND s.team_id IS NULL"
  const key = "teamId" in run.supersedes ? run.supersedes.teamId : run.supersedes.userId
  const waiting = await db.query<{ id: number }>(
    `SELECT r.id FROM lab_runs r JOIN lab_submissions s ON s.id = r.submission_id
     WHERE r.kind = 'submission' AND r.status = 'queued' AND s.lab_id = $1 AND s.id <> $2 AND ${same}`,
    [run.labId, run.submissionId, key]
  )
  let place = now
  for (const { id } of waiting.rows) {
    // Only while still queued — a worker may have claimed it meanwhile (it then finishes).
    const { rows } = await db.query<{ queued_at: Date | string }>(
      `UPDATE lab_runs SET status = 'superseded', finished_at = $2 WHERE id = $1 AND status = 'queued' RETURNING queued_at`,
      [id, now]
    )
    if (rows[0] && new Date(rows[0].queued_at) < place) place = new Date(rows[0].queued_at)
  }
  return enqueueRun(db, { kind: "submission", labVersionId: run.labVersionId, submissionId: run.submissionId }, place)
}

/** A queued run's place in the queue (1 = next to be claimed); null once it isn't queued. */
export async function queuePosition(db: Queryable, runId: number): Promise<number | null> {
  const { rows } = await db.query<{ status: string; priority: number; queued_at: Date | string }>(
    `SELECT status, priority, queued_at FROM lab_runs WHERE id = $1`,
    [runId]
  )
  const run = rows[0]
  if (!run || run.status !== "queued") return null
  const ahead = await db.query<{ n: string | number }>(
    `SELECT COUNT(*) AS n FROM lab_runs
     WHERE status = 'queued'
       AND (priority < $1 OR (priority = $1 AND (queued_at < $2 OR (queued_at = $2 AND id < $3))))`,
    [run.priority, run.queued_at, runId]
  )
  return Number(ahead.rows[0].n) + 1
}

/** Puts every run stuck in `running` back in the queue, then claims the next run, or null. */
export async function claimNextRun(db: Queryable, now: Date): Promise<ClaimedRun | null> {
  await db.query(
    `UPDATE lab_runs SET status = 'queued', started_at = NULL WHERE status = 'running' AND started_at < $1`,
    [new Date(now.getTime() - STUCK_AFTER_MS)]
  )
  for (;;) {
    const next = await db.query<{ id: number }>(
      `SELECT id FROM lab_runs WHERE status = 'queued' ORDER BY priority, queued_at, id LIMIT 1`
    )
    if (!next.rows[0]) return null
    const { rows } = await db.query<{
      id: number
      kind: RunKind
      lab_version_id: number
      submission_id: number | null
      tries: number
    }>(
      `UPDATE lab_runs SET status = 'running', started_at = $2, tries = tries + 1
       WHERE id = $1 AND status = 'queued'
       RETURNING id, kind, lab_version_id, submission_id, tries`,
      [next.rows[0].id, now]
    )
    // Another worker claimed it between the two queries — look again.
    const r = rows[0]
    if (r) return { id: r.id, kind: r.kind, labVersionId: r.lab_version_id, submissionId: r.submission_id, tries: r.tries }
  }
}

/** Ends a claimed run; false when the claim no longer holds it (taken back as stuck, or deleted). */
export async function finishRun(
  db: Queryable,
  run: ClaimedRun,
  end: { status: "done" | "error"; result?: unknown; error?: string },
  now: Date
): Promise<boolean> {
  const { rows } = await db.query(
    `UPDATE lab_runs SET status = $3, finished_at = $4, result = $5, error = $6
     WHERE id = $1 AND tries = $2 AND status = 'running' RETURNING id`,
    [run.id, run.tries, end.status, now, end.result === undefined ? null : JSON.stringify(end.result), end.error ?? null]
  )
  return rows.length > 0
}

/** Puts a claimed run back in the queue (the Runner couldn't be reached), noting why. */
export async function requeueRun(db: Queryable, run: ClaimedRun, error: string): Promise<void> {
  await db.query(
    `UPDATE lab_runs SET status = 'queued', started_at = NULL, error = $3
     WHERE id = $1 AND tries = $2 AND status = 'running'`,
    [run.id, run.tries, error]
  )
}
