// Lab Submissions (#161, ADR 0017): what a Student uploaded for a Lab — or a
// Team sent from its repository (#215) — where its check is in the queue, and
// what checking it gave. A submission belongs to its members (the uploader, or
// the Team's members when it was sent: `lab_submission_members`); a Student's
// latest is their Counted Lab Submission — late or not. Course scope is the
// Lab's: callers find the Lab for the course first, then ask by Lab id.
import type { Queryable } from "@/lib/db"
import { jsonColumn } from "@/lib/graded-quizzes/repository"
import type { LabCheck, LabResult, LabStepLog } from "./check"
import type { RunStatus } from "./repository"
import { enqueueSubmissionRun, queuePosition } from "./runs"
import type { LabFile } from "./upload"
import { fullName } from "@/lib/users/name"
import { resultFor } from "./commits"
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
  /** Sent from GitHub (#215): the tag and the commit it pointed at then; null for an upload. */
  commit: { tag: string; sha: string } | null
}

/** Where a GitHub send's code is (#215): the repository as it was named when sent, at that commit. */
export interface SubmissionCommit {
  teamId: number | null
  owner: string
  name: string
  tag: string
  sha: string
}

export interface LabSubmissionRecord extends LabSubmissionSummary {
  /** Who sent it (pressed ส่งงาน, or uploaded). */
  userId: number
  /** Whose it is — every member sees it and is scored by it. */
  members: number[]
  /** The members' names, by user id (#216: the commit counts name them). */
  memberNames: Record<number, string>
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
  tag_name: string | null
  commit_sha: string | null
}

const COLS = `id, lab_version_id, user_id, submitted_at, is_late, result, checked_at, tag_name, commit_sha`
/** The submissions a Student is a member of (`$2`) — theirs, or their Team's when sent. */
const MINE = `id IN (SELECT submission_id FROM lab_submission_members WHERE user_id = $2)`
const iso = (v: Date | string) => new Date(v).toISOString()
const RUN_TO_STATUS: Record<RunStatus, LabSubmissionStatus> = {
  queued: "queued",
  running: "running",
  done: "checked",
  error: "error",
  superseded: "superseded",
}

/**
 * Stores a submission and queues its check, superseding its members' earlier
 * one still waiting (`enqueueSubmissionRun`). An upload's one member is its
 * sender; a GitHub send (#215) carries its commit and the Team's members then.
 * Run inside a transaction.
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
    /** Default: the sender alone. */
    members?: number[]
    commit?: SubmissionCommit
  }
): Promise<number> {
  const c = input.commit
  const { rows } = await db.query<{ id: number }>(
    `INSERT INTO lab_submissions
       (lab_id, lab_version_id, user_id, files, submitted_at, is_late, team_id, repo_owner, repo_name, tag_name, commit_sha)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
    [
      input.labId,
      input.versionId,
      input.userId,
      JSON.stringify(input.files),
      input.submittedAt,
      input.isLate,
      c?.teamId ?? null,
      c?.owner ?? null,
      c?.name ?? null,
      c?.tag ?? null,
      c?.sha ?? null,
    ]
  )
  const submissionId = rows[0].id
  const members = [...new Set(input.members ?? [input.userId])]
  if (members.length === 0) throw new Error("a Lab Submission needs at least one member")
  for (const userId of members) {
    await db.query(`INSERT INTO lab_submission_members (submission_id, user_id) VALUES ($1, $2)`, [submissionId, userId])
  }
  await enqueueSubmissionRun(
    db,
    {
      labId: input.labId,
      // A Team's send supersedes the Team's own waiting send; an upload, its sender's.
      supersedes: c?.teamId != null ? { teamId: c.teamId } : { userId: input.userId },
      labVersionId: input.versionId,
      submissionId,
    },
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

/** A row's result as it scores `forUser` (#216: their per-Student items); as stored without one. */
function readResult(raw: LabResult | string | null, forUser?: number): LabResult | null {
  if (raw === null) return null
  const result = jsonColumn(raw)
  return forUser === undefined ? result : resultFor(result, forUser)
}

async function summarize(
  db: Queryable,
  rows: SubmissionRow[],
  countedId: number | null,
  forUser?: (row: SubmissionRow, k: number) => number | undefined
): Promise<LabSubmissionSummary[]> {
  const runs = await latestRuns(
    db,
    rows.map((r) => r.id)
  )
  return Promise.all(
    rows.map(async (r, k) => {
      const run = runs.get(r.id)
      const status = run ? RUN_TO_STATUS[run.status] : "queued"
      const result = readResult(r.result, forUser?.(r, k))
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
        commit: r.commit_sha && r.tag_name ? { tag: r.tag_name, sha: r.commit_sha } : null,
      }
    })
  )
}

/** The id of a Student's Counted Lab Submission (their latest), or null. */
async function countedId(db: Queryable, labId: number, userId: number): Promise<number | null> {
  const { rows } = await db.query<{ id: number }>(
    `SELECT id FROM lab_submissions WHERE lab_id = $1 AND ${MINE} ORDER BY submitted_at DESC, id DESC LIMIT 1`,
    [labId, userId]
  )
  return rows[0]?.id ?? null
}

/** One Student's submissions to a Lab — their Team's sends included — newest first (the first counts). */
export async function listLabSubmissions(db: Queryable, labId: number, userId: number): Promise<LabSubmissionSummary[]> {
  const { rows } = await db.query<SubmissionRow>(
    `SELECT ${COLS} FROM lab_submissions WHERE lab_id = $1 AND ${MINE} ORDER BY submitted_at DESC, id DESC`,
    [labId, userId]
  )
  return summarize(db, rows, rows[0]?.id ?? null, () => userId)
}

export interface CountedSubmission extends LabSubmissionSummary {
  userId: number
  result: LabResult | null
}

/**
 * Every Student's Counted Lab Submission (their latest) of a Lab, by user id —
 * a Team's send under each of its members. One submission may so appear more
 * than once: `countedSubmissionIds` gives each once.
 */
export async function listCountedSubmissions(db: Queryable, labId: number): Promise<Map<number, CountedSubmission>> {
  const { rows } = await db.query<SubmissionRow & { member_id: number }>(
    `SELECT ${COLS.split(", ").map((c) => `s.${c}`).join(", ")}, m.user_id AS member_id
     FROM lab_submissions s JOIN lab_submission_members m ON m.submission_id = s.id
     WHERE s.lab_id = $1 ORDER BY s.submitted_at DESC, s.id DESC`,
    [labId]
  )
  const latest = new Map<number, SubmissionRow>()
  for (const r of rows) if (!latest.has(r.member_id)) latest.set(r.member_id, r)
  const counted = [...latest.entries()]
  const summaries = await summarize(
    db,
    counted.map(([, r]) => r),
    null,
    (_r, k) => counted[k][0]
  )
  return new Map(
    counted.map(([memberId, r], k) => [
      memberId,
      { ...summaries[k], counted: true, userId: memberId, result: readResult(r.result, memberId) },
    ])
  )
}

/** The Counted Lab Submissions' ids, each once (a Team's send counts for each member). */
export const countedSubmissionIds = (counted: Map<number, CountedSubmission>): number[] => [
  ...new Set([...counted.values()].map((s) => s.id)),
]

/** Each of one Student's submissions' result (null until checked), by id. */
export async function listSubmissionResults(db: Queryable, labId: number, userId: number): Promise<Map<number, LabResult | null>> {
  const { rows } = await db.query<{ id: number; result: LabResult | string | null }>(
    `SELECT id, result FROM lab_submissions WHERE lab_id = $1 AND ${MINE}`,
    [labId, userId]
  )
  return new Map(rows.map((r) => [r.id, readResult(r.result, userId)]))
}

/** Whose a submission is (#215): the uploader, or the Team's members when it was sent. */
async function submissionMembers(db: Queryable, id: number): Promise<number[]> {
  const { rows } = await db.query<{ user_id: number }>(
    `SELECT user_id FROM lab_submission_members WHERE submission_id = $1 ORDER BY user_id`,
    [id]
  )
  return rows.map((m) => m.user_id)
}

/**
 * One submission of this Lab, everything included; null when it is another Lab's
 * or missing. `forUser`: its result as it scores that member (#216).
 */
export async function getLabSubmission(db: Queryable, labId: number, id: number, forUser?: number): Promise<LabSubmissionRecord | null> {
  const { rows } = await db.query<
    SubmissionRow & { files: Record<string, LabFile> | string; logs: LabStepLog[] | string | null; error: string | null }
  >(`SELECT ${COLS}, files, logs, error FROM lab_submissions WHERE lab_id = $1 AND id = $2::int`, [labId, id])
  const row = rows[0]
  if (!row) return null
  const names = await db.query<{ id: number; title: string | null; name: string }>(
    `SELECT u.id, u.title_th AS title, u.name FROM users u JOIN lab_submission_members m ON m.user_id = u.id
     WHERE m.submission_id = $1 ORDER BY u.id`,
    [row.id]
  )
  const members = names.rows.map((u) => u.id)
  // Counted when it is any member's latest (a member who left the Team may have sent since).
  let counted: number | null = null
  for (const userId of members) {
    if ((await countedId(db, labId, userId)) === row.id) {
      counted = row.id
      break
    }
  }
  const [summary] = await summarize(db, [row], counted, () => forUser)
  return {
    ...summary,
    userId: row.user_id,
    members,
    memberNames: Object.fromEntries(names.rows.map((u) => [u.id, fullName(u)])),
    files: jsonColumn(row.files),
    result: readResult(row.result, forUser),
    logs: row.logs === null ? null : jsonColumn(row.logs),
    error: row.error,
    checkedAt: row.checked_at === null ? null : iso(row.checked_at),
  }
}

/**
 * What the lab-worker checks: the submission's Version and either its uploaded
 * files as bytes or, for a GitHub send (#215), the commit to download; null when gone.
 */
export type SubmissionToCheck =
  | { versionId: number; files: Record<string, Uint8Array>; commit: null }
  | { versionId: number; files: null; commit: SubmissionCommit; members: number[] }

export async function getSubmissionToCheck(db: Queryable, id: number): Promise<SubmissionToCheck | null> {
  const { rows } = await db.query<{
    lab_version_id: number
    files: Record<string, LabFile> | string
    team_id: number | null
    repo_owner: string | null
    repo_name: string | null
    tag_name: string | null
    commit_sha: string | null
  }>(`SELECT lab_version_id, files, team_id, repo_owner, repo_name, tag_name, commit_sha FROM lab_submissions WHERE id = $1`, [id])
  const r = rows[0]
  if (!r) return null
  if (r.commit_sha && r.repo_owner && r.repo_name) {
    return {
      versionId: r.lab_version_id,
      files: null,
      commit: { teamId: r.team_id, owner: r.repo_owner, name: r.repo_name, tag: r.tag_name ?? "", sha: r.commit_sha },
      members: await submissionMembers(db, id),
    }
  }
  const files = jsonColumn(r.files)
  return {
    versionId: r.lab_version_id,
    files: Object.fromEntries(Object.entries(files).map(([name, f]) => [name, new TextEncoder().encode(f.text)])),
    commit: null,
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
          // A GitHub send's code is known only once checked (#215): its required files are kept then.
          `UPDATE lab_submissions SET result = $3, logs = $4, error = NULL, checked_at = $5, files = COALESCE($6, files)
           WHERE id = $1 AND lab_version_id = $2 RETURNING id`,
          [id, versionId, JSON.stringify(outcome.result), JSON.stringify(outcome.logs), now, outcome.files ? JSON.stringify(outcome.files) : null]
        )
      : await db.query(
          `UPDATE lab_submissions SET error = $3, checked_at = $4 WHERE id = $1 AND lab_version_id = $2 RETURNING id`,
          [id, versionId, outcome.error, now]
        )
  return rows.length > 0
}
