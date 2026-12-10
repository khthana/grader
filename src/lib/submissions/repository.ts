import type { Queryable } from "@/lib/db"
import type { CourseKey } from "@/lib/courses/types"
export type { Queryable, CourseKey }

export interface SubmissionInput {
  problemId: number
  userId: number
  courseCode: string
  courseYear: number
  courseSemester: number
  code: string
  language: string
  pointsEarned: number | null
  pointsMax: number | null
  isLate: boolean
  results: unknown
}

export interface SubmissionRecord {
  id: number
  problemId: number
  userId: number
  courseCode: string
  courseYear: number
  courseSemester: number
  code: string
  language: string
  pointsEarned: number | null
  pointsMax: number | null
  isLate: boolean
  results: unknown
  submittedAt: string
  reviewedAt: string | null
  reviewedBy: number | null
  manualScore: number | null
}

interface SubmissionRow {
  id: number
  problem_id: number
  user_id: number
  course_code: string
  course_year: number
  course_semester: number
  code: string
  language: string
  points_earned: string | null
  points_max: string | null
  is_late: boolean
  results: unknown
  submitted_at: string
  reviewed_at: string | null
  reviewed_by: number | null
  manual_score: string | null
}

function toRecord(row: SubmissionRow): SubmissionRecord {
  return {
    id: row.id,
    problemId: row.problem_id,
    userId: row.user_id,
    courseCode: row.course_code,
    courseYear: row.course_year,
    courseSemester: row.course_semester,
    code: row.code,
    language: row.language,
    pointsEarned: row.points_earned != null ? Number(row.points_earned) : null,
    pointsMax: row.points_max != null ? Number(row.points_max) : null,
    isLate: row.is_late,
    results: row.results,
    submittedAt: row.submitted_at,
    reviewedAt: row.reviewed_at,
    reviewedBy: row.reviewed_by,
    manualScore: row.manual_score != null ? Number(row.manual_score) : null,
  }
}

const SUB_COLS =
  `id, problem_id, user_id, course_code, course_year, course_semester, code, language,
   points_earned, points_max, is_late, results, submitted_at, reviewed_at, reviewed_by, manual_score`

export async function createSubmission(
  db: Queryable,
  input: SubmissionInput
): Promise<SubmissionRecord> {
  const { rows } = await db.query<SubmissionRow>(
    `INSERT INTO submissions
       (problem_id, user_id, course_code, course_year, course_semester,
        code, language, points_earned, points_max, is_late, results)
     VALUES ($1::int, $2::int, $3, $4::int, $5::int, $6, $7, $8, $9, $10, $11::jsonb)
     RETURNING ${SUB_COLS}`,
    [
      input.problemId,
      input.userId,
      input.courseCode,
      input.courseYear,
      input.courseSemester,
      input.code,
      input.language,
      input.pointsEarned,
      input.pointsMax,
      input.isLate,
      JSON.stringify(input.results),
    ]
  )
  return toRecord(rows[0])
}

export async function listSubmissions(
  db: Queryable,
  problemId: number
): Promise<SubmissionRecord[]> {
  const { rows } = await db.query<SubmissionRow>(
    `SELECT ${SUB_COLS} FROM submissions
     WHERE problem_id = $1::int
     ORDER BY submitted_at DESC`,
    [problemId]
  )
  return rows.map(toRecord)
}

export async function countSubmitted(
  db: Queryable,
  problemId: number,
  key: CourseKey
): Promise<number> {
  const { rows } = await db.query<{ count: string }>(
    `SELECT COUNT(DISTINCT s.user_id)::text AS count
     FROM submissions s
     JOIN enrollments e ON e.user_id = s.user_id
       AND e.course_code = s.course_code
       AND e.course_year = s.course_year
       AND e.course_semester = s.course_semester
     WHERE s.problem_id = $1::int
       AND s.course_code = $2 AND s.course_year = $3::int AND s.course_semester = $4::int`,
    [problemId, key.code, key.year, key.semester]
  )
  return Number(rows[0]?.count ?? 0)
}

export async function countPending(
  db: Queryable,
  problemId: number
): Promise<number> {
  const { rows } = await db.query<{ count: string }>(
    // Unreviewed Counted Submissions only (#223) — an earlier one can't be scored.
    `SELECT COUNT(*)::text AS count
     FROM submissions s
     JOIN (
       SELECT user_id, MAX(submitted_at) AS last_at
       FROM submissions WHERE problem_id = $1::int
       GROUP BY user_id
     ) latest ON latest.user_id = s.user_id AND s.submitted_at = latest.last_at
     WHERE s.problem_id = $1::int AND s.reviewed_at IS NULL`,
    [problemId]
  )
  return Number(rows[0]?.count ?? 0)
}

export async function getSubmission(
  db: Queryable,
  id: number
): Promise<SubmissionRecord | null> {
  const { rows } = await db.query<SubmissionRow>(
    `SELECT ${SUB_COLS} FROM submissions WHERE id = $1::int`,
    [id]
  )
  return rows[0] ? toRecord(rows[0]) : null
}

// Record a manual review. Scoped to the submission's problem: the write only
// lands when `id` belongs to `problemId`, so a caller that has authorized a
// problem can never touch another problem's (or course's) submission (#72).
// Returns null — nothing written — on a mismatch or unknown id.
export async function reviewSubmission(
  db: Queryable,
  { id, problemId }: { id: number; problemId: number },
  { manualScore, reviewedBy }: { manualScore: number | null; reviewedBy: number }
): Promise<SubmissionRecord | null> {
  const { rows } = await db.query<SubmissionRow>(
    // Only the Student's Counted Submission is written (#223) — checked in the
    // same statement, so a Submission arriving meanwhile can't slip past.
    `UPDATE submissions
     SET manual_score = $3, reviewed_by = $4::int, reviewed_at = NOW()
     WHERE id = $1::int AND problem_id = $2::int
       AND id = (
         SELECT id FROM submissions
         WHERE problem_id = $2::int
           AND user_id = (SELECT user_id FROM submissions WHERE id = $1::int)
         ORDER BY submitted_at DESC, id DESC
         LIMIT 1
       )
     RETURNING ${SUB_COLS}`,
    [id, problemId, manualScore, reviewedBy]
  )
  return rows[0] ? toRecord(rows[0]) : null
}

export interface SubmissionListItem {
  id: number
  userId: number
  /** The student's Title (คำนำหน้า), kept apart from the name — see users/name.ts#fullName. */
  studentTitle: string | null
  studentName: string
  studentIdCode: string | null
  /** The Student's Group (กลุ่มเรียน) in this course; null = none / not enrolled (#224). */
  studentGroup: string | null
  submittedAt: string
  isLate: boolean
  pointsEarned: number | null
  pointsMax: number | null
  manualScore: number | null
  effectiveScore: number | null
  reviewedAt: string | null
}

interface SubmissionListRow {
  id: number
  user_id: number
  student_title: string | null
  student_name: string
  student_id_code: string | null
  study_group: string | null
  submitted_at: string
  is_late: boolean
  points_earned: string | null
  points_max: string | null
  manual_score: string | null
  reviewed_at: string | null
}

export async function listSubmissionsForProblem(
  db: Queryable,
  problemId: number
): Promise<SubmissionListItem[]> {
  const { rows } = await db.query<SubmissionListRow>(
    `SELECT s.id, s.user_id,
            u.title_th AS student_title,
            u.name AS student_name,
            u.id_code AS student_id_code,
            e.study_group,
            s.submitted_at, s.is_late,
            s.points_earned, s.points_max, s.manual_score, s.reviewed_at
     FROM submissions s
     JOIN users u ON u.id = s.user_id
     LEFT JOIN enrollments e
       ON e.user_id = s.user_id AND e.course_code = s.course_code
      AND e.course_year = s.course_year AND e.course_semester = s.course_semester
     WHERE s.problem_id = $1::int
     ORDER BY s.submitted_at DESC`,
    [problemId]
  )
  return rows.map((row) => {
    const pointsEarned = row.points_earned != null ? Number(row.points_earned) : null
    const manualScore = row.manual_score != null ? Number(row.manual_score) : null
    return {
      id: row.id,
      userId: row.user_id,
      studentTitle: row.student_title,
      studentName: row.student_name,
      studentIdCode: row.student_id_code,
      studentGroup: row.study_group,
      submittedAt: row.submitted_at,
      isLate: row.is_late,
      pointsEarned,
      pointsMax: row.points_max != null ? Number(row.points_max) : null,
      manualScore,
      effectiveScore: manualScore ?? pointsEarned,
      reviewedAt: row.reviewed_at,
    }
  })
}

// The Counted Submission (submissions/counted.ts) — same keys, in SQL.
export async function getLastSubmission(
  db: Queryable,
  problemId: number,
  userId: number
): Promise<SubmissionRecord | null> {
  const { rows } = await db.query<SubmissionRow>(
    `SELECT ${SUB_COLS} FROM submissions
     WHERE problem_id = $1::int AND user_id = $2::int
     ORDER BY submitted_at DESC, id DESC
     LIMIT 1`,
    [problemId, userId]
  )
  return rows[0] ? toRecord(rows[0]) : null
}

export interface PendingSubmissionItem {
  id: number
  problemId: number
  problemTitle: string
  weekNo: number
  problemNo: number
  userId: number
  studentName: string
  studentIdCode: string | null
  submittedAt: string
  isLate: boolean
  pointsEarned: number | null
  pointsMax: number | null
}

interface PendingRow {
  id: number
  problem_id: number
  problem_title: string
  week_no: number
  problem_no: number
  user_id: number
  student_name: string
  student_id_code: string | null
  submitted_at: string
  is_late: boolean
  points_earned: string | null
  points_max: string | null
}

export async function getProblemIdsWithSubmissions(
  db: Queryable,
  key: CourseKey
): Promise<number[]> {
  const { rows } = await db.query<{ problem_id: number }>(
    `SELECT DISTINCT problem_id FROM submissions
     WHERE course_code = $1 AND course_year = $2::int AND course_semester = $3::int`,
    [key.code, key.year, key.semester]
  )
  return rows.map((r) => r.problem_id)
}

export async function listPendingSubmissions(
  db: Queryable,
  key: CourseKey
): Promise<PendingSubmissionItem[]> {
  const { rows } = await db.query<PendingRow>(
    `SELECT s.id, s.problem_id, p.title AS problem_title, w.week_no, p.problem_no,
            s.user_id, u.name AS student_name, u.id_code AS student_id_code,
            s.submitted_at, s.is_late, s.points_earned, s.points_max
     FROM submissions s
     JOIN problems p ON p.id = s.problem_id
     JOIN weeks w ON w.id = p.week_id
     JOIN users u ON u.id = s.user_id
     WHERE s.course_code = $1 AND s.course_year = $2::int AND s.course_semester = $3::int
       AND s.reviewed_at IS NULL
     ORDER BY s.submitted_at ASC`,
    [key.code, key.year, key.semester]
  )
  return rows.map((r) => ({
    id: r.id,
    problemId: r.problem_id,
    problemTitle: r.problem_title,
    weekNo: r.week_no,
    problemNo: r.problem_no,
    userId: r.user_id,
    studentName: r.student_name,
    studentIdCode: r.student_id_code,
    submittedAt: r.submitted_at,
    isLate: r.is_late,
    pointsEarned: r.points_earned != null ? Number(r.points_earned) : null,
    pointsMax: r.points_max != null ? Number(r.points_max) : null,
  }))
}
