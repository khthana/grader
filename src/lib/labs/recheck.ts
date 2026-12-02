// Re-checking Fixtures when the Runner Identity changes (#166, ADR 0017): the
// lab-worker asks the Runner its identity before each run and queues a Fixtures
// run (the highest priority) for every Lab whose current Version was checked on
// another one — once per change (`identity.ts#needsRecheck`). The re-check is
// kept apart from `fixtures_status`, so Students keep submitting meanwhile and
// after: passed → the Version stores the new identity; failed → no new Lab
// Window / Extension opens (`windowFixturesStatus`) until a manager acts.
import { recordSeenIdentity } from "@/lib/runner-identity/seen"
import { withTransaction, type Queryable } from "@/lib/db"
import type { FixturesReport } from "./fixtures"
import { identityKey, needsRecheck } from "./identity"
import { setFixturesResult, type FixturesStatus } from "./repository"
import { RunnerUnavailableError, type LabRunner, type RunnerIdentity } from "./runner"
import { enqueueRun } from "./runs"

interface CurrentRow {
  id: number
  fixtures_status: FixturesStatus
  compiler: string | null
  valgrind: string | null
  image_digest: string | null
  recheck_identity: string | null
}

/** Queues a re-check for every Lab whose current Version needs one on `live`; returns how many were queued. */
export async function queueRechecks(db: Queryable, live: RunnerIdentity, now: Date): Promise<number> {
  const { rows } = await db.query<CurrentRow>(
    `SELECT v.id, v.fixtures_status, v.compiler, v.valgrind, v.image_digest, v.recheck_identity
     FROM labs l JOIN lab_versions v ON v.id = l.current_version_id`
  )
  const key = identityKey(live)
  let queued = 0
  for (const v of rows) {
    const identity = { compiler: v.compiler, valgrind: v.valgrind, imageDigest: v.image_digest }
    if (!needsRecheck({ fixturesStatus: v.fixtures_status, identity, recheckIdentity: v.recheck_identity }, live)) continue
    const claimed = await withTransaction(async (tx) => {
      // Claimed over everything `needsRecheck` read: two workers seeing the same
      // change queue it once, and a re-check that passed meanwhile (storing the
      // new identity) leaves nothing to claim.
      const read: [string, string | null][] = [
        ["recheck_identity", v.recheck_identity],
        ["compiler", v.compiler],
        ["valgrind", v.valgrind],
        ["image_digest", v.image_digest],
      ]
      const params: unknown[] = [v.id, key]
      const same = read.map(([col, value]) => {
        if (value === null) return `${col} IS NULL`
        params.push(value)
        return `${col} = $${params.length}`
      })
      const { rows: won } = await tx.query(
        `UPDATE lab_versions SET recheck_status = 'pending', recheck_identity = $2, recheck_report = NULL, recheck_error = NULL
         WHERE id = $1 AND fixtures_status = 'passed' AND ${same.join(" AND ")}
         RETURNING id`,
        params
      )
      if (!won.length) return false
      // A re-check still waiting for an earlier change is the same work.
      await tx.query(
        `UPDATE lab_runs SET status = 'superseded', finished_at = $2 WHERE lab_version_id = $1 AND kind = 'fixtures' AND status = 'queued'`,
        [v.id, now]
      )
      await enqueueRun(tx, { kind: "fixtures", labVersionId: v.id }, now)
      return true
    }, db)
    if (claimed) queued++
  }
  return queued
}

/** The identity the Runner reports now; null when it can't be reached. */
export async function liveIdentity(runner: LabRunner): Promise<RunnerIdentity | null> {
  try {
    return await runner.identity()
  } catch (err) {
    if (err instanceof RunnerUnavailableError) return null
    throw err
  }
}

/** `queueRechecks` on the identity the Runner reports now; nothing when it can't be reached (the run itself retries). */
export async function queueRechecksFor(db: Queryable, runner: LabRunner, now: Date): Promise<number> {
  const live = await liveIdentity(runner)
  if (!live) return 0
  await recordSeenIdentity(db, live, now) // the Last Seen Runner Identity Graded Quizzes fall back on (#179)
  return queueRechecks(db, live, now)
}

/** A Fixtures run on a Version whose Fixtures already passed is a re-check (only `queueRechecks` queues one). */
export async function isRecheck(db: Queryable, versionId: number): Promise<boolean> {
  const { rows } = await db.query<{ fixtures_status: FixturesStatus }>(
    `SELECT fixtures_status FROM lab_versions WHERE id = $1`,
    [versionId]
  )
  return rows[0]?.fixtures_status === "passed"
}

/**
 * Stores a re-check: passed → the Version's report and Runner Identity become
 * the new ones and the re-check is cleared; failed (or the Runner refused the
 * job) → `recheck_status = 'failed'` with the report / reason. `fixtures_status`
 * stays `passed` either way.
 */
export async function setRecheckResult(
  db: Queryable,
  versionId: number,
  outcome: { report: FixturesReport } | { error: string },
  now: Date
): Promise<void> {
  if ("error" in outcome) {
    await db.query(
      `UPDATE lab_versions SET recheck_status = 'failed', recheck_report = NULL, recheck_error = $2, rechecked_at = $3 WHERE id = $1`,
      [versionId, outcome.error, now]
    )
    return
  }
  const { report } = outcome
  if (!report.passed) {
    await db.query(
      `UPDATE lab_versions SET recheck_status = 'failed', recheck_report = $2, recheck_error = NULL, rechecked_at = $3,
         recheck_identity = $4
       WHERE id = $1`,
      [versionId, JSON.stringify(report), now, identityKey(report.identity)]
    )
    return
  }
  // Passed: stored like a first check (report + identity; still `passed`), the re-check cleared.
  await setFixturesResult(db, versionId, { report }, now)
  await db.query(
    `UPDATE lab_versions SET recheck_status = NULL, recheck_identity = NULL, recheck_report = NULL, recheck_error = NULL,
       rechecked_at = $2
     WHERE id = $1`,
    [versionId, now]
  )
}
