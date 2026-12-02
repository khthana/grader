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
  /** This claim's number — finishing needs it. */
  tries: number
}

export async function enqueueRun(
  db: Queryable,
  run: { kind: RunKind; labVersionId: number },
  now: Date
): Promise<number> {
  const { rows } = await db.query<{ id: number }>(
    `INSERT INTO lab_runs (kind, priority, lab_version_id, queued_at) VALUES ($1, $2, $3, $4) RETURNING id`,
    [run.kind, RUN_PRIORITY[run.kind], run.labVersionId, now]
  )
  return rows[0].id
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
    const { rows } = await db.query<{ id: number; kind: RunKind; lab_version_id: number; tries: number }>(
      `UPDATE lab_runs SET status = 'running', started_at = $2, tries = tries + 1
       WHERE id = $1 AND status = 'queued'
       RETURNING id, kind, lab_version_id, tries`,
      [next.rows[0].id, now]
    )
    // Another worker claimed it between the two queries — look again.
    if (rows[0]) return { id: rows[0].id, kind: rows[0].kind, labVersionId: rows[0].lab_version_id, tries: rows[0].tries }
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
