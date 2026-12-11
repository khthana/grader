// Graded Quizzes (ADR 0014, #135): a Graded Quiz and its Versions. Every
// import writes a new Version; the Graded Quiz's title, description and time
// limit follow the latest one. Course-scoped reads only — an id from another
// course reads as null.

import type { Queryable } from "@/lib/db"
import type { CourseKey } from "@/lib/courses/types"
import type { GradedQuizContent } from "./import"
import type { VerifyReport } from "./verify"
import type { VerifierToolchain } from "./verifier"
import { parseKind, type GradedQuizKind } from "./kind"

export type VerifyStatus = "pending" | "passed" | "failed" | "not-needed"

export interface GradedQuizRecord {
  id: number
  weekId: number | null
  weekNo: number | null
  /** The file's `key` — one per course, kept by every re-import. */
  key: string
  /** Quiz, Exit Ticket or Milestone Check (#194, #219) — fixed at first import; its rules are `kind.ts#kindRules`. */
  kind: GradedQuizKind
  /** A Milestone Check's Project Milestone (#219); null otherwise, or when that Lab was deleted. */
  milestoneLabId: number | null
  title: string
  description: string
  /** The file's time limit. */
  timeLimitMin: number
  /** The time per person staff set (#136); null = the file's. Read through `timePerPerson`. */
  timeLimitOverrideMin: number | null
  /** The current (latest) Version. */
  versionNo: number
  maxScore: number
  verifyStatus: VerifyStatus
  /**
   * The toolchain the current Version was verified on (#141): its compiler and
   * image, and the Valgrind its report names; null when it never reached the
   * Verifier. Compared with the Verifier's by `toolchain.ts` (#179).
   */
  toolchain: VerifierToolchain | null
  /** Result Release (#140): when staff released the results to every Student; null = not released. */
  releasedAt: string | null
  createdAt: string
  updatedAt: string
}

export interface GradedQuizDetail extends GradedQuizRecord {
  /** The current Version's row id — an attempt is started on it. */
  versionId: number
  /** The current Version's parsed file — answers included: staff only. */
  content: GradedQuizContent
  /** The current Version's verify report (#141); null for a Version written before the Verifier. */
  verifyReport: VerifyReport | null
}

interface QuizRow {
  id: number
  week_id: number | null
  week_no: number | null
  quiz_key: string
  kind: GradedQuizKind
  milestone_lab_id: number | null
  title: string
  description: string
  time_limit_min: number
  time_limit_override_min: number | null
  released_at: Date | string | null
  created_at: Date | string
  updated_at: Date | string
}

interface VersionRow {
  id: number
  graded_quiz_id: number
  version_no: number
  max_score: number | string
  verify_status: VerifyStatus
  compiler_version: string | null
  image_digest: string | null
  valgrind: string | null
}

/** A Version's columns for `toRecord`; Valgrind is only in its stored report. */
const VERSION_COLS = `id, graded_quiz_id, version_no, max_score, verify_status, compiler_version, image_digest,
  verify_report->'toolchain'->>'valgrind' AS valgrind`

const QUIZ_SELECT = `
  SELECT g.id, g.week_id, w.week_no, g.quiz_key, g.kind, g.milestone_lab_id, g.title, g.description, g.time_limit_min, g.time_limit_override_min,
    g.released_at, g.created_at, g.updated_at
  FROM graded_quizzes g
  LEFT JOIN weeks w ON w.id = g.week_id`

const COURSE_WHERE = `g.course_code = $1 AND g.course_year = $2::int AND g.course_semester = $3::int`

const iso = (v: Date | string) => new Date(v).toISOString()
/** A JSONB column — pg parses it, pg-mem may hand back the text. */
export const jsonColumn = <T,>(v: T | string): T => (typeof v === "string" ? (JSON.parse(v) as T) : v)

function toRecord(row: QuizRow, version: VersionRow): GradedQuizRecord {
  return {
    id: row.id,
    weekId: row.week_id,
    weekNo: row.week_no,
    key: row.quiz_key,
    kind: row.kind,
    milestoneLabId: row.milestone_lab_id,
    title: row.title,
    description: row.description,
    timeLimitMin: row.time_limit_min,
    timeLimitOverrideMin: row.time_limit_override_min,
    versionNo: version.version_no,
    maxScore: Number(version.max_score),
    verifyStatus: version.verify_status,
    toolchain:
      version.compiler_version === null && version.image_digest === null && version.valgrind === null
        ? null
        : { compiler: version.compiler_version, valgrind: version.valgrind, imageDigest: version.image_digest },
    releasedAt: row.released_at === null ? null : iso(row.released_at),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  }
}

/** The latest Version of each Graded Quiz among `ids` (picked in JS — pg-mem has no DISTINCT ON). */
async function latestVersions(db: Queryable, ids: number[]): Promise<Map<number, VersionRow>> {
  const latest = new Map<number, VersionRow>()
  if (ids.length === 0) return latest
  const { rows } = await db.query<VersionRow>(
    `SELECT ${VERSION_COLS}
     FROM graded_quiz_versions WHERE graded_quiz_id = ANY($1::int[])`,
    [ids]
  )
  for (const row of rows) {
    const seen = latest.get(row.graded_quiz_id)
    if (!seen || row.version_no > seen.version_no) latest.set(row.graded_quiz_id, row)
  }
  return latest
}

export async function listGradedQuizzes(db: Queryable, key: CourseKey): Promise<GradedQuizRecord[]> {
  const { rows } = await db.query<QuizRow>(`${QUIZ_SELECT} WHERE ${COURSE_WHERE} ORDER BY g.id`, [
    key.code,
    key.year,
    key.semester,
  ])
  const versions = await latestVersions(
    db,
    rows.map((r) => r.id)
  )
  return rows.flatMap((r) => {
    const v = versions.get(r.id)
    return v ? [toRecord(r, v)] : []
  })
}

/** Course-scoped read: null unless the Graded Quiz belongs to `key`. */
export async function getGradedQuizForCourse(
  db: Queryable,
  key: CourseKey,
  id: number
): Promise<GradedQuizDetail | null> {
  const { rows } = await db.query<QuizRow>(`${QUIZ_SELECT} WHERE ${COURSE_WHERE} AND g.id = $4::int`, [
    key.code,
    key.year,
    key.semester,
    id,
  ])
  if (rows.length === 0) return null
  const { rows: versions } = await db.query<
    VersionRow & { content: GradedQuizContent | string; verify_report: VerifyReport | string | null }
  >(
    `SELECT ${VERSION_COLS}, content, verify_report
     FROM graded_quiz_versions WHERE graded_quiz_id = $1::int
     ORDER BY version_no DESC LIMIT 1`,
    [id]
  )
  if (versions.length === 0) return null
  const v = versions[0]
  return {
    ...toRecord(rows[0], v),
    versionId: v.id,
    content: jsonColumn(v.content),
    verifyReport: v.verify_report === null ? null : jsonColumn(v.verify_report),
  }
}

export interface GradedQuizWrite {
  weekId: number | null
  /** A Milestone Check's Project Milestone (#219) — only when created; a re-import keeps it. */
  milestoneLabId?: number | null
  content: GradedQuizContent
  createdBy: number
  /** The file's verify report (`verify.ts#verifyContent`) — its status is the Version's. */
  verification: VerifyReport
}

const verificationColumns = (r: VerifyReport) => [
  r.status,
  JSON.stringify(r),
  r.toolchain?.compiler ?? null,
  r.toolchain?.imageDigest ?? null,
]

async function insertVersion(db: Queryable, quizId: number, versionNo: number, data: GradedQuizWrite): Promise<number> {
  const { rows } = await db.query<{ id: number }>(
    `INSERT INTO graded_quiz_versions
       (graded_quiz_id, version_no, content, max_score, created_by, verify_status, verify_report, compiler_version, image_digest)
     VALUES ($1::int, $2::int, $3::jsonb, $4, $5::int, $6, $7::jsonb, $8, $9)
     RETURNING id`,
    [quizId, versionNo, JSON.stringify(data.content), data.content.maxScore, data.createdBy, ...verificationColumns(data.verification)]
  )
  return rows[0].id
}

/** "verify ใหม่": a Version's report replaced by a fresh one. */
export async function setVersionVerification(db: Queryable, versionId: number, report: VerifyReport): Promise<void> {
  await db.query(
    `UPDATE graded_quiz_versions
     SET verify_status = $2, verify_report = $3::jsonb, compiler_version = $4, image_digest = $5
     WHERE id = $1::int`,
    [versionId, ...verificationColumns(report)]
  )
}

/** How long a "verify ใหม่" holds its Version before another may take it (a crashed one doesn't block forever). */
export const VERIFY_CLAIM_MS = 5 * 60_000

/**
 * Claim the Version for one verify (#180): only when free, or claimed longer than
 * `VERIFY_CLAIM_MS` ago. True = claimed, stamped `now` — release with the same `now`.
 */
export async function claimVerify(db: Queryable, versionId: number, now: Date): Promise<boolean> {
  const { rows } = await db.query(
    `UPDATE graded_quiz_versions SET verify_started_at = $2
     WHERE id = $1::int AND (verify_started_at IS NULL OR verify_started_at < $3)
     RETURNING id`,
    [versionId, now, new Date(now.getTime() - VERIFY_CLAIM_MS)]
  )
  return rows.length > 0
}

/**
 * The verify that claimed `versionId` at `claimedAt` ended (whatever came of it).
 * Clears only its own claim — one that ran past `VERIFY_CLAIM_MS` may since have been taken.
 */
export async function releaseVerify(db: Queryable, versionId: number, claimedAt: Date): Promise<void> {
  await db.query(
    `UPDATE graded_quiz_versions SET verify_started_at = NULL WHERE id = $1::int AND verify_started_at = $2`,
    [versionId, claimedAt]
  )
}

type QuizRowWrite = Pick<
  GradedQuizRecord,
  "weekId" | "key" | "kind" | "milestoneLabId" | "title" | "description" | "timeLimitMin" | "timeLimitOverrideMin"
>

async function insertQuizRow(db: Queryable, course: CourseKey, q: QuizRowWrite): Promise<number> {
  const { rows } = await db.query<{ id: number }>(
    `INSERT INTO graded_quizzes
       (course_code, course_year, course_semester, week_id, quiz_key, kind, title, description, time_limit_min, time_limit_override_min,
        milestone_lab_id)
     VALUES ($1, $2::int, $3::int, $4::int, $5, $6, $7, $8, $9::int, $10::int, $11::int)
     RETURNING id`,
    [course.code, course.year, course.semester, q.weekId, q.key, q.kind, q.title, q.description, q.timeLimitMin, q.timeLimitOverrideMin,
      q.milestoneLabId]
  )
  return rows[0].id
}

/** A new Graded Quiz with Version 1. Run inside a transaction. */
export async function createGradedQuiz(db: Queryable, key: CourseKey, data: GradedQuizWrite): Promise<number> {
  const { content } = data
  const id = await insertQuizRow(db, key, {
    weekId: data.weekId,
    key: content.key,
    kind: parseKind(content.kind),
    milestoneLabId: data.milestoneLabId ?? null,
    title: content.title,
    description: content.description,
    timeLimitMin: content.timeLimitMin,
    timeLimitOverrideMin: null,
  })
  await insertVersion(db, id, 1, data)
  return id
}

/** Re-import: the next Version, and the Graded Quiz follows its file. Run inside a transaction. */
export async function addGradedQuizVersion(
  db: Queryable,
  id: number,
  data: GradedQuizWrite
): Promise<{ versionNo: number; versionId: number }> {
  const { content } = data
  const { rows } = await db.query<{ n: number | null }>(
    `SELECT MAX(version_no) AS n FROM graded_quiz_versions WHERE graded_quiz_id = $1::int`,
    [id]
  )
  const versionNo = Number(rows[0]?.n ?? 0) + 1
  await db.query(
    `UPDATE graded_quizzes
     SET week_id = $2::int, title = $3, description = $4, time_limit_min = $5::int, updated_at = now()
     WHERE id = $1::int`,
    [id, data.weekId, content.title, content.description, content.timeLimitMin]
  )
  const versionId = await insertVersion(db, id, versionNo, data)
  return { versionNo, versionId }
}

export async function isGradedQuizKeyTaken(db: Queryable, key: CourseKey, quizKey: string): Promise<boolean> {
  const { rows } = await db.query(
    `SELECT 1 FROM graded_quizzes g WHERE ${COURSE_WHERE} AND g.quiz_key = $4`,
    [key.code, key.year, key.semester, quizKey]
  )
  return rows.length > 0
}

export async function setGradedQuizWeek(db: Queryable, id: number, weekId: number | null): Promise<void> {
  await db.query(`UPDATE graded_quizzes SET week_id = $2::int, updated_at = now() WHERE id = $1::int`, [id, weekId])
}

/** A Milestone Check's Project Milestone (#219), set again by staff. */
export async function setGradedQuizMilestone(db: Queryable, id: number, labId: number): Promise<void> {
  await db.query(`UPDATE graded_quizzes SET milestone_lab_id = $2::int, updated_at = now() WHERE id = $1::int`, [id, labId])
}

export async function deleteGradedQuiz(db: Queryable, id: number): Promise<void> {
  await db.query(`DELETE FROM graded_quizzes WHERE id = $1::int`, [id])
}

/** How many questions a Version's file asks. */
export const questionCount = (content: GradedQuizContent) =>
  content.sections.reduce((n, s) => n + s.questions.length, 0)

/** One question of a Version's file by id, or null. */
export const findQuestion = (content: GradedQuizContent | null, questionId: string) =>
  content?.sections.flatMap((s) => s.questions).find((q) => q.id === questionId) ?? null

/** The time per person: staff's setting, else the file's time limit. */
export const timePerPerson = (q: Pick<GradedQuizRecord, "timeLimitMin" | "timeLimitOverrideMin">) =>
  q.timeLimitOverrideMin ?? q.timeLimitMin

/** Staff set the time per person; null goes back to the file's. */
export async function setTimeLimitOverride(db: Queryable, id: number, minutes: number | null): Promise<void> {
  await db.query(`UPDATE graded_quizzes SET time_limit_override_min = $2::int, updated_at = now() WHERE id = $1::int`, [
    id,
    minutes,
  ])
}

/** One Version's parsed file — an attempt is answered and shown on the Version it started on. */
export async function getVersionContent(db: Queryable, versionId: number): Promise<GradedQuizContent | null> {
  const { rows } = await db.query<{ content: GradedQuizContent | string }>(
    `SELECT content FROM graded_quiz_versions WHERE id = $1::int`,
    [versionId]
  )
  return rows.length === 0 ? null : jsonColumn(rows[0].content)
}

/** Result Release (#140): released at `at`, or taken back with null. */
export async function setGradedQuizReleased(db: Queryable, id: number, at: Date | null): Promise<void> {
  await db.query(`UPDATE graded_quizzes SET released_at = $2, updated_at = now() WHERE id = $1::int`, [id, at])
}

/** Each Version of a Graded Quiz: id → its number. */
export async function listVersionNos(db: Queryable, gradedQuizId: number): Promise<Map<number, number>> {
  const { rows } = await db.query<{ id: number; version_no: number }>(
    `SELECT id, version_no FROM graded_quiz_versions WHERE graded_quiz_id = $1::int`,
    [gradedQuizId]
  )
  return new Map(rows.map((r) => [r.id, r.version_no]))
}

/**
 * Course duplication (#147): each Graded Quiz of `source` into `target` as
 * Version 1 of its current Version — the file, its verify status + report as
 * they are (a passed one opens a window at once), the Week through `weekIds`
 * (source Week id → target's; unbound or unmapped stays unbound) and the time
 * per person. Never its windows, Make-ups, attempts, scores, events, lockouts,
 * release or older Versions. Run inside the duplication's transaction.
 */
export async function copyGradedQuizzes(
  db: Queryable,
  source: CourseKey,
  target: CourseKey,
  weekIds: ReadonlyMap<number, number>,
  actorId: number
): Promise<void> {
  for (const record of await listGradedQuizzes(db, source)) {
    const current = await latestVersions(db, [record.id])
    const versionId = current.get(record.id)?.id
    if (versionId === undefined) continue
    const id = await insertQuizRow(db, target, {
      ...record,
      weekId: record.weekId === null ? null : (weekIds.get(record.weekId) ?? null),
      // The source's Lab is another course's: tied again once the Labs are copied (`milestone.ts#copyCheckMilestones`).
      milestoneLabId: null,
    })
    // The Version row's own columns, so a report-less (pre-Verifier) Version keeps its status too.
    await db.query(
      `INSERT INTO graded_quiz_versions
         (graded_quiz_id, version_no, content, max_score, created_by, verify_status, verify_report, compiler_version, image_digest)
       SELECT $1::int, 1, content, max_score, $2::int, verify_status, verify_report, compiler_version, image_digest
       FROM graded_quiz_versions WHERE id = $3::int`,
      [id, actorId, versionId]
    )
  }
}
