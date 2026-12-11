// The lab-worker's one step (ADR 0017, #160): claim the next run, run it
// through the Runner, store what came of it. `scripts/lab-worker.ts` loops on it.
// What a run stores is written in one transaction with ending its claim, so a
// crash never leaves half of it (a promoted Version without its regrades).

import { withTransaction, type Queryable } from "@/lib/db"
import { GitHubError } from "@/lib/github/client"
import { safeLog } from "@/lib/logs"
import { checkSubmission } from "./check"
import { checkFixtures } from "./fixtures"
import { isRecheck, queueRechecksFor, setRecheckResult } from "./recheck"
import { applyRegrade, enqueueRegrades, regradeIfBehind } from "./regrade"
import { commitsToCount, filesToCheck } from "./repository-source"
import { getVersionBundle, promoteVersion, setFixturesResult, type PromotedVersion } from "./repository"
import { RunnerUnavailableError, type LabRunner } from "./runner"
import { claimNextRun, finishRun, requeueRun, type ClaimedRun, type RunKind } from "./runs"
import { getSubmissionToCheck, setSubmissionResult } from "./submissions"

export interface ProcessedRun {
  runId: number
  kind: RunKind
  /** done = stored; retry = back in the queue (Runner or GitHub unreachable); error = can't be run. */
  outcome: "done" | "retry" | "error"
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err))

/**
 * Claims and runs the next queued run; null when the queue is empty. First, a
 * Runner Identity change queues a re-check of the Fixtures it affects (#166) —
 * a Fixtures run, so it is claimed ahead of Students' work.
 */
export async function processNextRun(db: Queryable, runner: LabRunner, now: Date): Promise<ProcessedRun | null> {
  await queueRechecksFor(db, runner, now)
  const run = await claimNextRun(db, now)
  if (!run) return null
  const done = (outcome: ProcessedRun["outcome"]): ProcessedRun => ({ runId: run.id, kind: run.kind, outcome })
  try {
    if (run.kind === "fixtures") await runFixtures(db, runner, run, now)
    else if (run.kind === "submission") await runSubmission(db, runner, run, now)
    else if (run.kind === "regrade") await runRegrade(db, runner, run, now)
    else throw new Error(`ตรวจ run แบบ ${run.kind} ไม่ได้`)
    return done("done")
  } catch (err) {
    // The Runner, or GitHub for a repository's code (#215), out of reach: try again later.
    if (err instanceof RunnerUnavailableError || err instanceof GitHubError) {
      await requeueRun(db, run, err.message)
      return done("retry")
    }
    // Retrying won't help (the Runner refused the job, a broken Version): the run
    // ends, and a Fixtures run fails its Version / a submission notes why. A
    // regrade leaves the submission as it was — its old result still stands.
    await withTransaction(async (tx) => {
      if (!(await finishRun(tx, run, { status: "error", error: message(err) }, now))) return
      if (run.kind === "fixtures") {
        const store = (await isRecheck(tx, run.labVersionId)) ? setRecheckResult : setFixturesResult
        await store(tx, run.labVersionId, { error: message(err) }, now)
      }
      else if (run.kind === "submission" && run.submissionId !== null) {
        await setSubmissionResult(tx, run.submissionId, run.labVersionId, { error: message(err) }, now)
      }
    }, db)
    return done("error")
  }
}

/**
 * A Version's Fixtures, each checked like a Student's submission: all as
 * expected → passed. A newer Version that passes becomes the Lab's current one
 * and every Counted Lab Submission is queued for a regrade on it (#165). A
 * re-check after the Runner Identity changed (#166) stores only its own result.
 */
async function runFixtures(db: Queryable, runner: LabRunner, run: ClaimedRun, now: Date): Promise<void> {
  const bundle = await getVersionBundle(db, run.labVersionId)
  if (!bundle) throw new Error("ไม่พบ Lab Version นี้แล้ว")
  const report = await checkFixtures(bundle, runner)
  const promoted = await withTransaction(async (tx): Promise<{ version: PromotedVersion; regraded: number } | null> => {
    // Stored only while this claim still holds the run — a run taken back as stuck is someone else's now.
    if (!(await finishRun(tx, run, { status: "done", result: { passed: report.passed } }, now))) return null
    if (await isRecheck(tx, run.labVersionId)) {
      await setRecheckResult(tx, run.labVersionId, { report }, now)
      return null
    }
    await setFixturesResult(tx, run.labVersionId, { report }, now)
    if (!report.passed) return null
    const version = await promoteVersion(tx, run.labVersionId, now)
    if (!version || version.versionNo === 1) return null
    return { version, regraded: await enqueueRegrades(tx, version.labId, run.labVersionId, now) }
  }, db)
  if (!promoted) return
  const { version, regraded } = promoted
  await safeLog(db, {
    actorId: version.createdBy,
    actorEmail: version.createdByEmail,
    action: "lab.update",
    targetId: version.labId,
    detail: `${version.title}: version ${version.versionNo} ใช้งาน — regrade ${regraded} งาน`,
  })
}

/**
 * A Student's Lab Submission, checked on the Version it was submitted to. One
 * sent just as a newer Version took over is then regraded onto it.
 */
async function runSubmission(db: Queryable, runner: LabRunner, run: ClaimedRun, now: Date): Promise<void> {
  const submission = run.submissionId === null ? null : await getSubmissionToCheck(db, run.submissionId)
  if (!submission) throw new Error("ไม่พบงานที่ส่งนี้แล้ว")
  const bundle = await getVersionBundle(db, run.labVersionId)
  if (!bundle) throw new Error("ไม่พบ Lab Version นี้แล้ว")
  const files = await filesToCheck(submission, bundle.pack)
  const check = await checkSubmission(bundle, files, runner, "lab", await commitsToCount(db, submission))
  await withTransaction(async (tx) => {
    if (!(await finishRun(tx, run, { status: "done", result: { auto_total: check.result.auto_total } }, now))) return
    await setSubmissionResult(tx, run.submissionId!, run.labVersionId, check, now)
    await regradeIfBehind(tx, run.submissionId!, now)
  }, db)
}

/** A Counted Lab Submission checked again on the run's (new) Version; applied only when done and still current. */
async function runRegrade(db: Queryable, runner: LabRunner, run: ClaimedRun, now: Date): Promise<void> {
  const submission = run.submissionId === null ? null : await getSubmissionToCheck(db, run.submissionId)
  if (!submission) throw new Error("ไม่พบงานที่ส่งนี้แล้ว")
  const bundle = await getVersionBundle(db, run.labVersionId)
  if (!bundle) throw new Error("ไม่พบ Lab Version นี้แล้ว")
  const files = await filesToCheck(submission, bundle.pack)
  const check = await checkSubmission(bundle, files, runner, "regrade", await commitsToCount(db, submission))
  await withTransaction(async (tx) => {
    if (!(await finishRun(tx, run, { status: "done", result: { auto_total: check.result.auto_total } }, now))) return
    await applyRegrade(tx, run.submissionId!, run.labVersionId, check, now)
  }, db)
}
