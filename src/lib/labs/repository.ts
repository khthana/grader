// Labs (ADR 0017, #160): a Lab and its Lab Versions. Every Lab Pack upload is a
// new Version the system numbers; a Version is usable only once its Fixtures
// pass, which the lab-worker checks from the queue (`queue.ts`). The Lab's
// current Version (`labs.current_version_id`) is Version 1 at first, then each
// newer Version whose Fixtures pass (`promoteVersion`, #165) — one that fails
// never replaces it. Course-scoped reads only — an id from another course reads as null.

import type { Queryable } from "@/lib/db"
import type { CourseKey } from "@/lib/courses/types"
import { jsonColumn } from "@/lib/graded-quizzes/repository"
import type { LabCategory } from "./category"
import type { FixturesReport } from "./fixtures"
import type { RecheckStatus } from "./identity"
import type { LabFixture, LabPack } from "./pack"
import type { RunnerIdentity } from "./runner"
import { enqueueRun } from "./runs"

export type { LabCategory } from "./category"

export type FixturesStatus = "pending" | "passed" | "failed"
export type RunStatus = "queued" | "running" | "done" | "error" | "superseded"

/** What a Version is checked with: the parsed pack, its overlay files and its Fixtures. */
export interface LabBundle {
  pack: LabPack
  overlay: Record<string, Uint8Array>
  fixtures: LabFixture[]
}

export interface LabRecord {
  id: number
  title: string
  weekId: number | null
  weekNo: number | null
  /** The current Version — Students submit to it and are scored on it (#165). */
  currentVersionId: number
  versionNo: number
  fixturesStatus: FixturesStatus
  /**
   * A re-check of the current Version after the Runner Identity changed (#166);
   * failed = no new Lab Window / Extension opens (`identity.ts#windowFixturesStatus`).
   */
  recheckStatus: RecheckStatus | null
  /** Result Release (#163): when the results reached Students; null = not released. */
  releasedAt: string | null
  /** Which Category Score it counts toward — "project" = a Project Milestone (#213). */
  category: LabCategory
  createdAt: string
  updatedAt: string
}

export interface LabVersionDetail {
  id: number
  versionNo: number
  pack: LabPack
  /** The overlay's file names (the bytes stay in the database). */
  overlayFiles: string[]
  fixtureNames: string[]
  notices: string[]
  fixturesStatus: FixturesStatus
  fixturesReport: FixturesReport | null
  fixturesError: string | null
  /** The Runner the Fixtures were checked on; null until checked. */
  identity: RunnerIdentity | null
  checkedAt: string | null
  /** A re-check after the Runner Identity changed (#166): pending, or failed with its report / reason. */
  recheck: { status: RecheckStatus; report: FixturesReport | null; error: string | null; at: string | null } | null
  /** The Version's latest Fixtures run in the queue. */
  fixturesRun: { status: RunStatus; queuedAt: string; startedAt: string | null; error: string | null } | null
  createdAt: string
}

export interface LabDetail extends LabRecord {
  /** Newest first. */
  versions: LabVersionDetail[]
}


interface LabRow {
  id: number
  title: string
  week_id: number | null
  week_no: number | null
  current_version_id: number | null
  released_at: Date | string | null
  category: LabCategory
  created_at: Date | string
  updated_at: Date | string
}

interface VersionRow {
  id: number
  lab_id: number
  version_no: number
  fixtures_status: FixturesStatus
  recheck_status: RecheckStatus | null
}

const iso = (v: Date | string) => new Date(v).toISOString()
const isoOrNull = (v: Date | string | null) => (v === null ? null : iso(v))

const toBase64 = (files: Record<string, Uint8Array>) =>
  Object.fromEntries(Object.entries(files).map(([name, bytes]) => [name, Buffer.from(bytes).toString("base64")]))
const fromBase64 = (files: Record<string, string>) =>
  Object.fromEntries(Object.entries(files).map(([name, b64]) => [name, new Uint8Array(Buffer.from(b64, "base64"))]))

const LAB_SELECT = `
  SELECT l.id, l.title, l.week_id, w.week_no, l.current_version_id, l.released_at, l.category, l.created_at, l.updated_at
  FROM labs l
  LEFT JOIN weeks w ON w.id = l.week_id`
// pg-mem takes no alias on UPDATE / DELETE, so the writes use the bare columns.
const COURSE_COLS = `course_code = $1 AND course_year = $2::int AND course_semester = $3::int`
const COURSE_WHERE = `l.course_code = $1 AND l.course_year = $2::int AND l.course_semester = $3::int`
const courseParams = (course: CourseKey) => [course.code, course.year, course.semester]

function toRecord(row: LabRow, current: VersionRow): LabRecord {
  return {
    id: row.id,
    title: row.title,
    weekId: row.week_id,
    weekNo: row.week_no,
    currentVersionId: current.id,
    versionNo: current.version_no,
    fixturesStatus: current.fixtures_status,
    recheckStatus: current.recheck_status,
    releasedAt: isoOrNull(row.released_at),
    category: row.category,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  }
}

/** The Lab's current Version among its Versions: the one it points at (else, unset, the newest). */
function pickCurrent<V extends { id: number; version_no: number }>(versions: V[], currentId: number | null): V | undefined {
  return (
    versions.find((v) => v.id === currentId) ??
    versions.reduce<V | undefined>((newest, v) => (!newest || v.version_no > newest.version_no ? v : newest), undefined)
  )
}

/** Each Lab's Versions with the id of its current one, by Lab id. */
async function versionsByLab<T extends object>(
  db: Queryable,
  labIds: number[],
  cols: string
): Promise<Map<number, (T & { id: number; lab_id: number; version_no: number; current_version_id: number | null })[]>> {
  type Row = T & { id: number; lab_id: number; version_no: number; current_version_id: number | null }
  const byLab = new Map<number, Row[]>()
  if (labIds.length === 0) return byLab
  const { rows } = await db.query<Row>(
    `SELECT v.id, v.lab_id, v.version_no, ${cols}, l.current_version_id
     FROM lab_versions v JOIN labs l ON l.id = v.lab_id WHERE v.lab_id = ANY($1::int[])`,
    [labIds]
  )
  for (const row of rows) byLab.set(row.lab_id, [...(byLab.get(row.lab_id) ?? []), row])
  return byLab
}

/** Each Lab's current Version, by Lab id. */
async function currentVersions(db: Queryable, labIds: number[]): Promise<Map<number, VersionRow>> {
  const current = new Map<number, VersionRow>()
  for (const [labId, versions] of await versionsByLab<VersionRow>(db, labIds, "v.fixtures_status, v.recheck_status")) {
    const picked = pickCurrent(versions, versions[0].current_version_id)
    if (picked) current.set(labId, picked)
  }
  return current
}

/**
 * A new Lab with Version 1 (the bundle as parsed) and its Fixtures run queued.
 * Run inside a transaction by the caller.
 */
export async function createLab(
  db: Queryable,
  course: CourseKey,
  input: { weekId: number | null; bundle: LabBundle & { notices: string[] }; createdBy: number; now?: Date }
): Promise<{ labId: number; versionId: number }> {
  const now = input.now ?? new Date()
  const { rows } = await db.query<{ id: number }>(
    `INSERT INTO labs (course_code, course_year, course_semester, week_id, title, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $6) RETURNING id`,
    [course.code, course.year, course.semester, input.weekId, input.bundle.pack.title, now]
  )
  const labId = rows[0].id
  const versionId = await insertVersion(db, labId, 1, input.bundle, input.createdBy, now)
  await db.query(`UPDATE labs SET current_version_id = $2 WHERE id = $1`, [labId, versionId])
  await enqueueRun(db, { kind: "fixtures", labVersionId: versionId }, now)
  return { labId, versionId }
}

/**
 * A new Version of a Lab (#165) — numbered after the last — with its Fixtures
 * run queued. It is not current until its Fixtures pass (`promoteVersion`).
 * Run inside a transaction by the caller.
 */
export async function addLabVersion(
  db: Queryable,
  labId: number,
  input: { bundle: LabBundle & { notices: string[] }; createdBy: number; now?: Date }
): Promise<{ versionId: number; versionNo: number }> {
  const now = input.now ?? new Date()
  const { rows } = await db.query<{ n: number | null }>(`SELECT MAX(version_no) AS n FROM lab_versions WHERE lab_id = $1`, [labId])
  const versionNo = Number(rows[0]?.n ?? 0) + 1
  const versionId = await insertVersion(db, labId, versionNo, input.bundle, input.createdBy, now)
  await db.query(`UPDATE labs SET updated_at = $2 WHERE id = $1`, [labId, now])
  await enqueueRun(db, { kind: "fixtures", labVersionId: versionId }, now)
  return { versionId, versionNo }
}

/** A Version that just became its Lab's current one. */
export interface PromotedVersion {
  labId: number
  title: string
  versionNo: number
  /** Who uploaded it — the regrade it starts is logged as theirs. */
  createdBy: number | null
  createdByEmail: string | null
}

/**
 * Makes a Version whose Fixtures just passed the Lab's current one — when it
 * is newer than the current one (an older Version passing late never takes
 * over). Null when it didn't become current.
 */
export async function promoteVersion(db: Queryable, versionId: number, now: Date): Promise<PromotedVersion | null> {
  const { rows } = await db.query<{
    lab_id: number
    version_no: number
    created_by: number | null
    email: string | null
    title: string
    current_version_id: number | null
  }>(
    `SELECT v.lab_id, v.version_no, v.created_by, u.email, l.title, l.current_version_id
     FROM lab_versions v JOIN labs l ON l.id = v.lab_id LEFT JOIN users u ON u.id = v.created_by WHERE v.id = $1`,
    [versionId]
  )
  const v = rows[0]
  if (!v || v.current_version_id === versionId) return null
  const was = v.current_version_id
  if (was !== null) {
    const current = await db.query<{ version_no: number }>(`SELECT version_no FROM lab_versions WHERE id = $1`, [was])
    if (current.rows[0] && current.rows[0].version_no > v.version_no) return null
  }
  // Only over the Version read above — a concurrent promotion of a newer one wins.
  const moved = await db.query(
    was === null
      ? `UPDATE labs SET current_version_id = $2, updated_at = $3 WHERE id = $1 AND current_version_id IS NULL RETURNING id`
      : `UPDATE labs SET current_version_id = $2, updated_at = $3 WHERE id = $1 AND current_version_id = $4 RETURNING id`,
    was === null ? [v.lab_id, versionId, now] : [v.lab_id, versionId, now, was]
  )
  return moved.rows.length ? { labId: v.lab_id, title: v.title, versionNo: v.version_no, createdBy: v.created_by, createdByEmail: v.email } : null
}

async function insertVersion(
  db: Queryable,
  labId: number,
  versionNo: number,
  bundle: LabBundle & { notices: string[] },
  createdBy: number,
  now: Date
): Promise<number> {
  const fixtures = bundle.fixtures.map((f) => ({ name: f.name, files: toBase64(f.files), expected: f.expected }))
  const { rows } = await db.query<{ id: number }>(
    `INSERT INTO lab_versions (lab_id, version_no, pack, overlay, fixtures, notices, created_by, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [
      labId,
      versionNo,
      JSON.stringify(bundle.pack),
      JSON.stringify(toBase64(bundle.overlay)),
      JSON.stringify(fixtures),
      JSON.stringify(bundle.notices),
      createdBy,
      now,
    ]
  )
  return rows[0].id
}

export async function listLabs(db: Queryable, course: CourseKey): Promise<LabRecord[]> {
  const { rows } = await db.query<LabRow>(`${LAB_SELECT} WHERE ${COURSE_WHERE} ORDER BY w.week_no, l.id`, courseParams(course))
  const current = await currentVersions(
    db,
    rows.map((r) => r.id)
  )
  return rows.filter((r) => current.has(r.id)).map((r) => toRecord(r, current.get(r.id)!))
}

interface VersionDetailRow extends VersionRow {
  pack: LabPack | string
  overlay: Record<string, string> | string
  fixtures: { name: string }[] | string
  notices: string[] | string
  fixtures_report: FixturesReport | string | null
  fixtures_error: string | null
  compiler: string | null
  valgrind: string | null
  image_digest: string | null
  checked_at: Date | string | null
  recheck_report: FixturesReport | string | null
  recheck_error: string | null
  rechecked_at: Date | string | null
  created_at: Date | string
}

interface RunRow {
  lab_version_id: number
  status: RunStatus
  queued_at: Date | string
  started_at: Date | string | null
  error: string | null
}

/** One Lab of this course with every Version (newest first); null when it is another course's or missing. */
export async function getLabForCourse(db: Queryable, course: CourseKey, id: number): Promise<LabDetail | null> {
  const { rows } = await db.query<LabRow>(`${LAB_SELECT} WHERE ${COURSE_WHERE} AND l.id = $4::int`, [
    ...courseParams(course),
    id,
  ])
  if (!rows[0]) return null
  const versions = (
    await db.query<VersionDetailRow>(
      `SELECT id, lab_id, version_no, pack, overlay, fixtures, notices, fixtures_status, fixtures_report, fixtures_error,
         compiler, valgrind, image_digest, checked_at, recheck_status, recheck_report, recheck_error, rechecked_at, created_at
       FROM lab_versions WHERE lab_id = $1 ORDER BY version_no DESC`,
      [id]
    )
  ).rows
  const current = pickCurrent(versions, rows[0].current_version_id)
  if (!current) return null
  const runs = (
    await db.query<RunRow>(
      `SELECT lab_version_id, status, queued_at, started_at, error FROM lab_runs
       WHERE kind = 'fixtures' AND lab_version_id = ANY($1::int[]) ORDER BY id`,
      [versions.map((v) => v.id)]
    )
  ).rows
  // In id order, so each Version keeps its newest run.
  const lastRun = new Map(runs.map((r) => [r.lab_version_id, r]))
  return {
    ...toRecord(rows[0], current),
    versions: versions.map((v) => {
      const run = lastRun.get(v.id)
      return {
        id: v.id,
        versionNo: v.version_no,
        pack: jsonColumn(v.pack),
        overlayFiles: Object.keys(jsonColumn(v.overlay)).sort(),
        fixtureNames: jsonColumn(v.fixtures).map((f) => f.name),
        notices: jsonColumn(v.notices),
        fixturesStatus: v.fixtures_status,
        fixturesReport: v.fixtures_report === null ? null : jsonColumn(v.fixtures_report),
        fixturesError: v.fixtures_error,
        identity:
          v.compiler === null && v.valgrind === null && v.image_digest === null
            ? null
            : { compiler: v.compiler, valgrind: v.valgrind, imageDigest: v.image_digest },
        checkedAt: isoOrNull(v.checked_at),
        recheck: v.recheck_status
          ? {
              status: v.recheck_status,
              report: v.recheck_report === null ? null : jsonColumn(v.recheck_report),
              error: v.recheck_error,
              at: isoOrNull(v.rechecked_at),
            }
          : null,
        fixturesRun: run
          ? { status: run.status, queuedAt: iso(run.queued_at), startedAt: isoOrNull(run.started_at), error: run.error }
          : null,
        createdAt: iso(v.created_at),
      }
    }),
  }
}

/** Sets the optional Week label; false when the Lab isn't this course's. */
export async function setLabWeek(
  db: Queryable,
  course: CourseKey,
  id: number,
  weekId: number | null,
  now = new Date()
): Promise<boolean> {
  const { rows } = await db.query(
    `UPDATE labs SET week_id = $5, updated_at = $6 WHERE ${COURSE_COLS} AND id = $4::int RETURNING id`,
    [...courseParams(course), id, weekId, now]
  )
  return rows.length > 0
}

/**
 * Releases a Lab's results to Students (`at`) or takes them back (null); false
 * when the Lab isn't this course's. The caller keeps the first release time.
 */
export async function setLabReleased(db: Queryable, course: CourseKey, id: number, at: Date | null): Promise<boolean> {
  const { rows } = await db.query(
    `UPDATE labs SET released_at = $5 WHERE ${COURSE_COLS} AND id = $4::int RETURNING id`,
    [...courseParams(course), id, at]
  )
  return rows.length > 0
}

/** Marks the Lab as a Project Milestone or back as a Lab (#213); false when it isn't this course's. */
export async function setLabCategory(db: Queryable, course: CourseKey, id: number, category: LabCategory): Promise<boolean> {
  const { rows } = await db.query(
    `UPDATE labs SET category = $5, updated_at = now() WHERE ${COURSE_COLS} AND id = $4::int RETURNING id`,
    [...courseParams(course), id, category]
  )
  return rows.length > 0
}

/** The current Version of a Lab read with its Versions. */
export function currentVersionOf(lab: LabDetail): LabVersionDetail {
  return lab.versions.find((v) => v.id === lab.currentVersionId)!
}

/** Each Version's pack of these Labs: lab id → { current Version's pack, version id → pack }. */
export async function listLabPacks(
  db: Queryable,
  labIds: number[]
): Promise<Map<number, { current: LabPack; byVersion: Map<number, LabPack> }>> {
  const out = new Map<number, { current: LabPack; byVersion: Map<number, LabPack> }>()
  for (const [labId, versions] of await versionsByLab<{ pack: LabPack | string }>(db, labIds, "v.pack")) {
    const current = pickCurrent(versions, versions[0].current_version_id)!
    out.set(labId, {
      current: jsonColumn(current.pack),
      byVersion: new Map(versions.map((v) => [v.id, jsonColumn(v.pack)])),
    })
  }
  return out
}

/** Deletes a Lab with its Versions and queued runs; false when it isn't this course's. */
export async function deleteLab(db: Queryable, course: CourseKey, id: number): Promise<boolean> {
  const { rows } = await db.query(
    `DELETE FROM labs WHERE ${COURSE_COLS} AND id = $4::int RETURNING id`,
    [...courseParams(course), id]
  )
  return rows.length > 0
}

/** A Version's pack and number; null when it is gone. */
export async function getVersionPack(db: Queryable, versionId: number): Promise<{ pack: LabPack; versionNo: number } | null> {
  const { rows } = await db.query<{ pack: LabPack | string; version_no: number }>(
    `SELECT pack, version_no FROM lab_versions WHERE id = $1`,
    [versionId]
  )
  return rows[0] ? { pack: jsonColumn(rows[0].pack), versionNo: rows[0].version_no } : null
}

/** A Version's bundle for checking (the lab-worker); null when it is gone. */
export async function getVersionBundle(db: Queryable, versionId: number): Promise<LabBundle | null> {
  const { rows } = await db.query<{
    pack: LabPack | string
    overlay: Record<string, string> | string
    fixtures: { name: string; files: Record<string, string>; expected: Record<string, unknown> }[] | string
  }>(`SELECT pack, overlay, fixtures FROM lab_versions WHERE id = $1`, [versionId])
  if (!rows[0]) return null
  return {
    pack: jsonColumn(rows[0].pack),
    overlay: fromBase64(jsonColumn(rows[0].overlay)),
    fixtures: jsonColumn(rows[0].fixtures).map((f) => ({ name: f.name, files: fromBase64(f.files), expected: f.expected })),
  }
}

/** Stores a Version's Fixtures result: the report (passed / failed), or why the job couldn't run (failed). */
export async function setFixturesResult(
  db: Queryable,
  versionId: number,
  outcome: { report: FixturesReport } | { error: string },
  now: Date
): Promise<void> {
  if ("report" in outcome) {
    const { report } = outcome
    await db.query(
      `UPDATE lab_versions SET fixtures_status = $2, fixtures_report = $3, fixtures_error = NULL,
         compiler = $4, valgrind = $5, image_digest = $6, checked_at = $7
       WHERE id = $1`,
      [
        versionId,
        report.passed ? "passed" : "failed",
        JSON.stringify(report),
        report.identity?.compiler ?? null,
        report.identity?.valgrind ?? null,
        report.identity?.imageDigest ?? null,
        now,
      ]
    )
  } else {
    await db.query(
      `UPDATE lab_versions SET fixtures_status = 'failed', fixtures_report = NULL, fixtures_error = $2, checked_at = $3
       WHERE id = $1`,
      [versionId, outcome.error, now]
    )
  }
}
