// The lab-worker's one step (ADR 0017, #160): claim the next run, run it
// through the Runner, store what came of it. `scripts/lab-worker.ts` loops on it.

import type { Queryable } from "@/lib/db"
import { checkSubmission } from "./check"
import { checkFixtures } from "./fixtures"
import { getVersionBundle, setFixturesResult } from "./repository"
import { RunnerUnavailableError, type LabRunner } from "./runner"
import { claimNextRun, finishRun, requeueRun, type ClaimedRun, type RunKind } from "./runs"
import { getSubmissionToCheck, setSubmissionResult } from "./submissions"

export interface ProcessedRun {
  runId: number
  kind: RunKind
  /** done = stored; retry = back in the queue (Runner unreachable); error = can't be run. */
  outcome: "done" | "retry" | "error"
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err))

/** Claims and runs the next queued run; null when the queue is empty. */
export async function processNextRun(db: Queryable, runner: LabRunner, now: Date): Promise<ProcessedRun | null> {
  const run = await claimNextRun(db, now)
  if (!run) return null
  const done = (outcome: ProcessedRun["outcome"]): ProcessedRun => ({ runId: run.id, kind: run.kind, outcome })
  try {
    if (run.kind === "fixtures") await runFixtures(db, runner, run, now)
    else if (run.kind === "submission") await runSubmission(db, runner, run, now)
    else throw new Error(`ยังตรวจ run แบบ ${run.kind} ไม่ได้`)
    return done("done")
  } catch (err) {
    if (err instanceof RunnerUnavailableError) {
      await requeueRun(db, run, err.message)
      return done("retry")
    }
    // Retrying won't help (the Runner refused the job, a broken Version): the run
    // ends, and a Fixtures run fails its Version / a submission notes why.
    if (await finishRun(db, run, { status: "error", error: message(err) }, now)) {
      if (run.kind === "fixtures") await setFixturesResult(db, run.labVersionId, { error: message(err) }, now)
      else if (run.submissionId !== null) await setSubmissionResult(db, run.submissionId, { error: message(err) }, now)
    }
    return done("error")
  }
}

/** A Version's Fixtures, each checked like a Student's submission: all as expected → passed. */
async function runFixtures(db: Queryable, runner: LabRunner, run: ClaimedRun, now: Date): Promise<void> {
  const bundle = await getVersionBundle(db, run.labVersionId)
  if (!bundle) throw new Error("ไม่พบ Lab Version นี้แล้ว")
  const report = await checkFixtures(bundle, runner)
  // Stored only while this claim still holds the run — a run taken back as stuck is someone else's now.
  if (await finishRun(db, run, { status: "done", result: { passed: report.passed } }, now)) {
    await setFixturesResult(db, run.labVersionId, { report }, now)
  }
}

/** A Student's Lab Submission, checked on the Version it was submitted to. */
async function runSubmission(db: Queryable, runner: LabRunner, run: ClaimedRun, now: Date): Promise<void> {
  const submission = run.submissionId === null ? null : await getSubmissionToCheck(db, run.submissionId)
  if (!submission) throw new Error("ไม่พบงานที่ส่งนี้แล้ว")
  const bundle = await getVersionBundle(db, submission.versionId)
  if (!bundle) throw new Error("ไม่พบ Lab Version นี้แล้ว")
  const check = await checkSubmission(bundle, submission.files, runner)
  if (await finishRun(db, run, { status: "done", result: { auto_total: check.result.auto_total } }, now)) {
    await setSubmissionResult(db, run.submissionId!, check, now)
  }
}
