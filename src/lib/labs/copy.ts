// Course Duplication copies Labs (#167, CONTEXT "Course Duplication"): each Lab
// becomes one Version — its source's current one (pack, overlay, Fixtures) as
// Version 1 — with its Week label matched by week number. Never its Lab Windows,
// Extensions, submissions, runs, manual scores, release or older Versions. The
// copy's Fixtures are queued (pending) unless the source passed on the identity
// the Runner reports now (`identity.ts#copyKeepsFixtures`) — then it is passed
// at once, with the source's report. Run inside the duplication's transaction.
import type { Queryable } from "@/lib/db"
import type { CourseKey } from "@/lib/courses/types"
import { copyKeepsFixtures, type RecheckStatus } from "./identity"
import { listLabs, type FixturesStatus } from "./repository"
import type { RunnerIdentity } from "./runner"
import { enqueueRun } from "./runs"

interface SourceStatusRow {
  fixtures_status: FixturesStatus
  recheck_status: RecheckStatus | null
  compiler: string | null
  valgrind: string | null
  image_digest: string | null
}

export async function copyLabs(
  db: Queryable,
  source: CourseKey,
  target: CourseKey,
  opts: { weekIds: ReadonlyMap<number, number>; actorId: number; live: RunnerIdentity | null; now?: Date }
): Promise<void> {
  const now = opts.now ?? new Date()
  for (const lab of await listLabs(db, source)) {
    const { rows } = await db.query<SourceStatusRow>(
      `SELECT fixtures_status, recheck_status, compiler, valgrind, image_digest FROM lab_versions WHERE id = $1::int`,
      [lab.currentVersionId]
    )
    const v = rows[0]
    if (!v) continue
    const keep = copyKeepsFixtures(
      {
        fixturesStatus: v.fixtures_status,
        recheckStatus: v.recheck_status,
        identity: { compiler: v.compiler, valgrind: v.valgrind, imageDigest: v.image_digest },
      },
      opts.live
    )

    const weekId = lab.weekId === null ? null : (opts.weekIds.get(lab.weekId) ?? null)
    const created = await db.query<{ id: number }>(
      `INSERT INTO labs (course_code, course_year, course_semester, week_id, title, category, created_at, updated_at)
       VALUES ($1, $2::int, $3::int, $4, $5, $7, $6, $6) RETURNING id`,
      [target.code, target.year, target.semester, weekId, lab.title, now, lab.category]
    )
    const labId = created.rows[0].id
    // Kept → the source's report, identity and check time; else none (checked again).
    const version = await db.query<{ id: number }>(
      `INSERT INTO lab_versions (lab_id, version_no, pack, overlay, fixtures, notices, created_by, created_at,
         fixtures_status, fixtures_report, compiler, valgrind, image_digest, checked_at)
       SELECT $1::int, 1, pack, overlay, fixtures, notices, $2::int, $3::timestamptz,
         CASE WHEN $4::boolean THEN 'passed' ELSE 'pending' END,
         CASE WHEN $4::boolean THEN fixtures_report END,
         CASE WHEN $4::boolean THEN compiler END,
         CASE WHEN $4::boolean THEN valgrind END,
         CASE WHEN $4::boolean THEN image_digest END,
         CASE WHEN $4::boolean THEN checked_at END
       FROM lab_versions WHERE id = $5::int
       RETURNING id`,
      [labId, opts.actorId, now, keep, lab.currentVersionId]
    )
    const versionId = version.rows[0].id
    await db.query(`UPDATE labs SET current_version_id = $2::int WHERE id = $1::int`, [labId, versionId])
    if (!keep) await enqueueRun(db, { kind: "fixtures", labVersionId: versionId }, now)
  }
}
