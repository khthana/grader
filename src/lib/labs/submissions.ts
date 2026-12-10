// Lab Submissions (#161, ADR 0017): what a Student uploaded for a Lab, where its
// check is in the queue, and what checking it gave. The latest submission of a
// (Lab, Student) is the Counted Lab Submission — late or not. Course scope is
// the Lab's: callers find the Lab for the course first, then ask by Lab id.
import type { Queryable } from "@/lib/db"
import { jsonColumn } from "@/lib/graded-quizzes/repository"
import type { LabCheck, LabResult, LabStepLog } from "./check"
import type { RunStatus } from "./repository"
import { enqueueSubmissionRun, queuePosition } from "./runs"
import type { LabFile } from "./upload"
import { resultPenalties } from "./penalty"

/** Where a submission's check is: waiting / being checked / checked / couldn't be / replaced while waiting. */
export type LabSubmissionStatus = "queued" | "running" | "checked" | "error" | "superseded"

export interface LabSubmissionSummary {
  id: number
  versionId: number
  submittedAt: string
  isLate: boolean
  status: LabSubmissionStatus
  /** 1 = next to be checked; null unless queued. */
  queuePosition: number | null
  /** Null until checked. */
  autoTotal: number | null
  /** The ids of the Pack Penalties that apply (#214); empty until checked. */
  penalties: string[]
  /** The latest submission — the one that counts. */
  counted: boolean
}

export interface LabSubmissionRecord extends LabSubmissionSummary {
  userId: number
  files: Record<string, LabFile>
  result: LabResult | null
  /** Each Runner step's full output — staff only. */
  logs: LabStepLog[] | null
  /** Why the check couldn't run — staff only. */
  error: string | null
  checkedAt: string | null
}

interface SubmissionRow {
  id: number
  lab_version_id: number
  user_id: number
  submitted_at: Date | string
  is_late: boolean
  result: LabResult | string | null
  checked_at: Date | string | null
}

const COLS = `id, lab_version_id, user_id, submitted_at, is_late, result, checked_at`
const iso = (v: Date | string) => new Date(v).toISOString()
const RUN_TO_STATUS: Record<RunStatus, LabSubmissionStatus> = {
  queued: "queued",
  running: "running",
  done: "checked",
  error: "error",
  superseded: "superseded",
}

/**
 * Stores a submission and queues its check, superseding the Student's earlier
 * one still waiting (`enqueueSubmissionRun`). Run inside a transaction.
 */
export async function createLabSubmission(
  db: Queryable,
  input: {
    labId: number
    versionId: number
    userId: number
    files: Record<string, LabFile>
    submittedAt: Date
    isLate: boolean
  }
): Promise<number> {
  const { rows } = await db.query<{ id: number }>(
    `INSERT INTO lab_submissions (lab_id, lab_version_id, user_id, files, submitted_at, is_late)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [input.labId, input.versionId, input.userId, JSON.stringify(input.files), input.submittedAt, input.isLate]
  )
  const submissionId = rows[0].id
  await enqueueSubmissionRun(
    db,
    { labId: input.labId, userId: input.userId, labVersionId: input.versionId, submissionId },
    input.submittedAt
  )
  return submissionId
}

/**
 * Each submission's latest run (status + id), by submission id. A regrade
 * counts only once done (#165): while it waits, runs or fails, the submission
 * still reads as its last check — its old result stands.
 */
async function latestRuns(db: Queryable, ids: number[]): Promise<Map<number, { id: number; status: RunStatus }>> {
  const byId = new Map<number, { id: number; status: RunStatus }>()
  if (ids.length === 0) return byId
  const { rows } = await db.query<{ id: number; submission_id: number; status: RunStatus }>(
    `SELECT id, submission_id, status FROM lab_runs
     WHERE submission_id = ANY($1::int[]) AND (kind <> 'regrade' OR status = 'done') ORDER BY id`,
    [ids]
  )
  for (const r of rows) byId.set(r.submission_id, { id: r.id, status: r.status })
  return byId
}

async function summarize(db: Queryable, rows: SubmissionRow[], countedId: number | null): Promise<LabSubmissionSummary[]> {
  const runs = await latestRuns(
    db,
    rows.map((r) => r.id)
  )
  return Promise.all(
    rows.map(async (r) => {
      const run = runs.get(r.id)
      const status = run ? RUN_TO_STATUS[run.status] : "queued"
      const result = r.result === null ? null : jsonColumn(r.result)
      return {
        id: r.id,
        versionId: r.lab_version_id,
        submittedAt: iso(r.submitted_at),
        isLate: r.is_late,
        status,
        queuePosition: run && status === "queued" ? await queuePosition(db, run.id) : null,
        autoTotal: result?.auto_total ?? null,
        penalties: resultPenalties(result),
        counted: r.id === countedId,
      }
    })
  )
}

/** The id of a Student's Counted Lab Submission (their latest), or null. */
async function countedId(db: Queryable, labId: number, userId: number): Promise<number | null> {
  const { rows } = await db.query<{ id: number }>(
    `SELECT id FROM lab_submissions WHERE lab_id = $1 AND user_id = $2 ORDER BY submitted_at DESC, id DESC LIMIT 1`,
    [labId, userId]
  )
  return rows[0]?.id ?? null
}

/** One Student's submissions to a Lab, newest first (the first counts). */
export async function listLabSubmissions(db: Queryable, labId: number, userId: number): Promise<LabSubmissionSummary[]> {
  const { rows } = await db.query<SubmissionRow>(
    `SELECT ${COLS} FROM lab_submissions WHERE lab_id = $1 AND user_id = $2 ORDER BY submitted_at DESC, id DESC`,
    [labId, userId]
  )
  return summarize(db, rows, rows[0]?.id ?? null)
}

export interface CountedSubmission extends LabSubmissionSummary {
  userId: number
  result: LabResult | null
}

/** Every Student's Counted Lab Submission (their latest) of a Lab, by user id. */
export async function listCountedSubmissions(db: Queryable, labId: number): Promise<Map<number, CountedSubmission>> {
  const { rows } = await db.query<SubmissionRow>(
    `SELECT ${COLS} FROM lab_submissions WHERE lab_id = $1 ORDER BY submitted_at DESC, id DESC`,
    [labId]
  )
  const latest = new Map<number, SubmissionRow>()
  for (const r of rows) if (!latest.has(r.user_id)) latest.set(r.user_id, r)
  const counted = [...latest.values()]
  const summaries = await summarize(db, counted, null)
  return new Map(
    counted.map((r, k) => [
      r.user_id,
      { ...summaries[k], counted: true, userId: r.user_id, result: r.result === null ? null : jsonColumn(r.result) },
    ])
  )
}

/** Each of one Student's submissions' result (null until checked), by id. */
export async function listSubmissionResults(db: Queryable, labId: number, userId: number): Promise<Map<number, LabResult | null>> {
  const { rows } = await db.query<{ id: number; result: LabResult | string | null }>(
    `SELECT id, result FROM lab_submissions WHERE lab_id = $1 AND user_id = $2`,
    [labId, userId]
  )
  return new Map(rows.map((r) => [r.id, r.result === null ? null : jsonColumn(r.result)]))
}

/** One submission of this Lab, everything included; null when it is another Lab's or missing. */
export async function getLabSubmission(db: Queryable, labId: number, id: number): Promise<LabSubmissionRecord | null> {
  const { rows } = await db.query<
    SubmissionRow & { files: Record<string, LabFile> | string; logs: LabStepLog[] | string | null; error: string | null }
  >(`SELECT ${COLS}, files, logs, error FROM lab_submissions WHERE lab_id = $1 AND id = $2::int`, [labId, id])
  const row = rows[0]
  if (!row) return null
  const [summary] = await summarize(db, [row], await countedId(db, labId, row.user_id))
  return {
    ...summary,
    userId: row.user_id,
    files: jsonColumn(row.files),
    result: row.result === null ? null : jsonColumn(row.result),
    logs: row.logs === null ? null : jsonColumn(row.logs),
    error: row.error,
    checkedAt: row.checked_at === null ? null : iso(row.checked_at),
  }
}

/** What the lab-worker checks: the submission's Version and its files as bytes; null when gone. */
export async function getSubmissionToCheck(
  db: Queryable,
  id: number
): Promise<{ versionId: number; files: Record<string, Uint8Array> } | null> {
  const { rows } = await db.query<{ lab_version_id: number; files: Record<string, LabFile> | string }>(
    `SELECT lab_version_id, files FROM lab_submissions WHERE id = $1`,
    [id]
  )
  if (!rows[0]) return null
  const files = jsonColumn(rows[0].files)
  return {
    versionId: rows[0].lab_version_id,
    files: Object.fromEntries(Object.entries(files).map(([name, f]) => [name, new TextEncoder().encode(f.text)])),
  }
}

/**
 * Stores what checking a submission on `versionId` gave, or why it couldn't be
 * checked — only while the submission is still on that Version (a regrade
 * onto a newer one may have landed first, #165). False when not stored.
 */
export async function setSubmissionResult(
  db: Queryable,
  id: number,
  versionId: number,
  outcome: LabCheck | { error: string },
  now: Date
): Promise<boolean> {
  const { rows } =
    "result" in outcome
      ? await db.query(
          `UPDATE lab_submissions SET result = $3, logs = $4, error = NULL, checked_at = $5
           WHERE id = $1 AND lab_version_id = $2 RETURNING id`,
          [id, versionId, JSON.stringify(outcome.result), JSON.stringify(outcome.logs), now]
        )
      : await db.query(
          `UPDATE lab_submissions SET error = $3, checked_at = $4 WHERE id = $1 AND lab_version_id = $2 RETURNING id`,
          [id, versionId, outcome.error, now]
        )
  return rows.length > 0
}
