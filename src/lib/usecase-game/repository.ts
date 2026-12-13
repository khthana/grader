import type { Queryable } from "@/lib/db"
import type { CourseKey } from "@/lib/courses/types"
import type { CheckRecord } from "./check-record"

/** A stored Use Case Game check (#12). */
export interface GameCheck extends CheckRecord {
  userId: number
  receivedAt: string
}

const COURSE = `course_code = $1 AND course_year = $2::int AND course_semester = $3::int`
const keyParams = (key: CourseKey) => [key.code, key.year, key.semester]

/**
 * Keep one check of a Student in a course; false when that check (same
 * scenario, run and check number) is already kept — the game sends again when
 * it isn't sure the first one arrived. Check + INSERT, as pg-mem's ON CONFLICT
 * is weak; the unique constraint settles two sends racing past the check.
 */
export async function saveGameCheck(db: Queryable, key: CourseKey, userId: number, r: CheckRecord): Promise<boolean> {
  const same = await db.query(
    `SELECT 1 FROM usecase_game_checks
      WHERE ${COURSE} AND user_id = $4::int AND scenario = $5 AND run_no = $6::int AND check_no = $7::int`,
    [...keyParams(key), userId, r.scenario, r.runNo, r.checkNo]
  )
  if (same.rows.length > 0) return false
  try {
    await db.query(
      `INSERT INTO usecase_game_checks
         (course_code, course_year, course_semester, user_id, scenario, level, run_no, check_no,
          checked_at, passed, mistakes, reveals_used)
       VALUES ($1, $2::int, $3::int, $4::int, $5, $6::int, $7::int, $8::int, $9::timestamptz, $10::boolean, $11::jsonb, $12::int)`,
      [
        ...keyParams(key),
        userId,
        r.scenario,
        r.level,
        r.runNo,
        r.checkNo,
        r.checkedAt,
        r.passed,
        JSON.stringify(r.mistakes),
        r.revealsUsed,
      ]
    )
  } catch (err) {
    if ((err as { code?: string }).code === "23505") return false
    throw err
  }
  return true
}

/** Every check kept in a course, oldest first — the staff report (#14). */
export async function listGameChecks(db: Queryable, key: CourseKey): Promise<GameCheck[]> {
  return selectChecks(db, COURSE, keyParams(key))
}

/** One Student's every check in a course, oldest first — their history in the staff report (#14). */
export async function listStudentGameChecks(db: Queryable, key: CourseKey, userId: number): Promise<GameCheck[]> {
  return selectChecks(db, `${COURSE} AND user_id = $4::int`, [...keyParams(key), userId])
}

async function selectChecks(db: Queryable, where: string, params: unknown[]): Promise<GameCheck[]> {
  const { rows } = await db.query<GameCheck & { checkedAt: Date | string; receivedAt: Date | string }>(
    `SELECT user_id AS "userId", scenario, level, run_no AS "runNo", check_no AS "checkNo",
            checked_at AS "checkedAt", passed, mistakes, reveals_used AS "revealsUsed", received_at AS "receivedAt"
       FROM usecase_game_checks WHERE ${where} ORDER BY id`,
    params
  )
  return rows.map((r) => ({
    ...r,
    checkedAt: new Date(r.checkedAt).toISOString(),
    receivedAt: new Date(r.receivedAt).toISOString(),
  }))
}
