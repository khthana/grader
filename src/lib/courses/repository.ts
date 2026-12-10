import type { Queryable } from "@/lib/db"
import type { CourseKey, CourseRecord } from "./types"
import { DEFAULT_LANGUAGE } from "@/lib/languages"
import { newestTermFirst } from "./term"
import { disabledFeaturesOf, featuresForLanguage, featuresFromDisabled, type CourseFeatures } from "./features"
import { DEFAULT_CATEGORY, type CategorySettings } from "@/lib/graded-quizzes/category"
export type { Queryable, CourseKey, CourseRecord }

export interface NewCourse {
  code: string
  year: number
  semester: number
  nameTh: string
  nameEn: string
  program?: string | null
  language?: string
  features?: CourseFeatures
  gradedQuizCategory?: CategorySettings
  labCategory?: CategorySettings
  projectCategory?: CategorySettings
}

interface CourseRow {
  code: string
  year: number
  semester: number
  name_th: string
  name_en: string
  program: string | null
  language: string
  disabled_features: string[] | null
  graded_quiz_scale_to: string | number
  graded_quiz_drop_lowest: number
  lab_scale_to: string | number
  lab_drop_lowest: number
  project_scale_to: string | number
  project_drop_lowest: number
  created_at: string
}

function toRecord(row: CourseRow): CourseRecord {
  return {
    code: row.code,
    year: row.year,
    semester: row.semester,
    nameTh: row.name_th,
    nameEn: row.name_en,
    program: row.program,
    language: row.language,
    features: featuresForLanguage(featuresFromDisabled(row.disabled_features), row.language),
    gradedQuizCategory: { scaleTo: Number(row.graded_quiz_scale_to), dropLowest: row.graded_quiz_drop_lowest },
    labCategory: { scaleTo: Number(row.lab_scale_to), dropLowest: row.lab_drop_lowest },
    projectCategory: { scaleTo: Number(row.project_scale_to), dropLowest: row.project_drop_lowest },
    createdAt: row.created_at,
  }
}

const SELECT_COLS =
  `code, year, semester, name_th, name_en, program, language, disabled_features, graded_quiz_scale_to, graded_quiz_drop_lowest, lab_scale_to, lab_drop_lowest, project_scale_to, project_drop_lowest, created_at`

export async function createCourse(
  db: Queryable,
  input: NewCourse
): Promise<CourseRecord> {
  const category = input.gradedQuizCategory ?? DEFAULT_CATEGORY
  const lab = input.labCategory ?? DEFAULT_CATEGORY
  const project = input.projectCategory ?? DEFAULT_CATEGORY
  const { rows } = await db.query<CourseRow>(
    `INSERT INTO courses (code, year, semester, name_th, name_en, program, language, disabled_features,
                          graded_quiz_scale_to, graded_quiz_drop_lowest, lab_scale_to, lab_drop_lowest,
                          project_scale_to, project_drop_lowest)
     VALUES ($1, $2::int, $3::int, $4, $5, $6, $7, $8, $9::numeric, $10::int, $11::numeric, $12::int, $13::numeric, $14::int)
     RETURNING ${SELECT_COLS}`,
    [
      input.code,
      input.year,
      input.semester,
      input.nameTh,
      input.nameEn,
      input.program ?? null,
      input.language ?? DEFAULT_LANGUAGE,
      input.features ? disabledFeaturesOf(input.features) : [],
      category.scaleTo,
      category.dropLowest,
      lab.scaleTo,
      lab.dropLowest,
      project.scaleTo,
      project.dropLowest,
    ]
  )
  return toRecord(rows[0])
}

export async function getCourseByKey(
  db: Queryable,
  key: CourseKey
): Promise<CourseRecord | null> {
  const { rows } = await db.query<CourseRow>(
    `SELECT ${SELECT_COLS} FROM courses
     WHERE code = $1 AND year = $2::int AND semester = $3::int`,
    [key.code, key.year, key.semester]
  )
  return rows[0] ? toRecord(rows[0]) : null
}

export async function updateCourse(
  db: Queryable,
  key: CourseKey,
  input: Pick<NewCourse, "nameTh" | "nameEn" | "program" | "language" | "features" | "gradedQuizCategory" | "labCategory" | "projectCategory">
): Promise<CourseRecord | null> {
  // language, features and the category setting are updated only when supplied — a names-only edit
  // leaves them as they are.
  const params: unknown[] = [key.code, key.year, key.semester, input.nameTh, input.nameEn, input.program ?? null]
  let extra = ""
  if (input.language !== undefined) {
    params.push(input.language)
    extra += `, language = $${params.length}`
  }
  if (input.features !== undefined) {
    params.push(disabledFeaturesOf(input.features))
    extra += `, disabled_features = $${params.length}`
  }
  if (input.gradedQuizCategory !== undefined) {
    params.push(input.gradedQuizCategory.scaleTo, input.gradedQuizCategory.dropLowest)
    extra += `, graded_quiz_scale_to = $${params.length - 1}::numeric, graded_quiz_drop_lowest = $${params.length}::int`
  }
  if (input.labCategory !== undefined) {
    params.push(input.labCategory.scaleTo, input.labCategory.dropLowest)
    extra += `, lab_scale_to = $${params.length - 1}::numeric, lab_drop_lowest = $${params.length}::int`
  }
  if (input.projectCategory !== undefined) {
    params.push(input.projectCategory.scaleTo, input.projectCategory.dropLowest)
    extra += `, project_scale_to = $${params.length - 1}::numeric, project_drop_lowest = $${params.length}::int`
  }
  const { rows } = await db.query<CourseRow>(
    `UPDATE courses
     SET name_th = $4, name_en = $5, program = $6${extra}, updated_at = now()
     WHERE code = $1 AND year = $2::int AND semester = $3::int
     RETURNING ${SELECT_COLS}`,
    params
  )
  return rows[0] ? toRecord(rows[0]) : null
}

export interface CourseCascadeCounts {
  students: number
  problems: number
  submissions: number
}

/**
 * Counts the meaningful data that an `ON DELETE CASCADE` would destroy along
 * with a course. Weeks and instructor assignments are scaffolding created at
 * course creation, so they are intentionally excluded — an "empty" course
 * (only seeded weeks + its creator) reports all zeros and can be deleted
 * without a confirmation prompt.
 */
export async function getCourseCascadeCounts(
  db: Queryable,
  key: CourseKey
): Promise<CourseCascadeCounts> {
  const params = [key.code, key.year, key.semester]
  const where = `course_code = $1 AND course_year = $2::int AND course_semester = $3::int`

  const [students, problems, submissions] = await Promise.all([
    db.query<{ n: string }>(`SELECT COUNT(*)::int AS n FROM enrollments WHERE ${where}`, params),
    db.query<{ n: string }>(`SELECT COUNT(*)::int AS n FROM problems WHERE ${where}`, params),
    db.query<{ n: string }>(`SELECT COUNT(*)::int AS n FROM submissions WHERE ${where}`, params),
  ])

  return {
    students: Number(students.rows[0].n),
    problems: Number(problems.rows[0].n),
    submissions: Number(submissions.rows[0].n),
  }
}

export async function deleteCourse(
  db: Queryable,
  key: CourseKey
): Promise<boolean> {
  const { rows } = await db.query<{ code: string }>(
    `DELETE FROM courses WHERE code = $1 AND year = $2::int AND semester = $3::int
     RETURNING code`,
    [key.code, key.year, key.semester]
  )
  return rows.length > 0
}

export async function assignInstructor(
  db: Queryable,
  key: CourseKey,
  userId: number
): Promise<void> {
  await db.query(
    `INSERT INTO course_instructors (course_code, course_year, course_semester, user_id)
     VALUES ($1, $2::int, $3::int, $4::int)
     ON CONFLICT (course_code, course_year, course_semester, user_id) DO NOTHING`,
    [key.code, key.year, key.semester, userId]
  )
}

export interface CourseStaff {
  id: number
  /** The Title (คำนำหน้า), kept apart from `name` — see users/name.ts#fullName. */
  title: string | null
  name: string
  email: string
}

export interface StaffCandidate {
  id: number
  /** The Title (คำนำหน้า), kept apart from `name` — see users/name.ts#fullName. */
  title: string | null
  name: string
  email: string
  roles: string[]
}

export async function searchStaffCandidates(
  db: Queryable,
  search: string
): Promise<StaffCandidate[]> {
  const hasSearch = search.trim() !== ""
  const params: unknown[] = []
  let filter = ""
  if (hasSearch) {
    params.push(`%${search.trim()}%`)
    filter = `AND (u.name ILIKE $1 OR u.email ILIKE $1)`
  }

  const { rows } = await db.query<{ id: number; title: string | null; name: string; email: string }>(
    `SELECT DISTINCT u.id, u.title_th AS title, u.name, u.email
     FROM users u
     JOIN user_roles ur ON ur.user_id = u.id
     JOIN roles r ON r.id = ur.role_id
     WHERE r.name IN ('Instructor', 'TA') ${filter}
     ORDER BY u.name
     LIMIT 20`,
    params
  )
  if (rows.length === 0) return []

  const ids = rows.map((r) => r.id)
  const placeholders = ids.map((_, i) => `$${i + 1}`).join(",")
  const { rows: roleRows } = await db.query<{ user_id: number; name: string }>(
    `SELECT ur.user_id, r.name
     FROM user_roles ur JOIN roles r ON r.id = ur.role_id
     WHERE ur.user_id IN (${placeholders})
     ORDER BY r.name`,
    ids
  )
  const byUser = new Map<number, string[]>()
  for (const rr of roleRows) {
    const list = byUser.get(rr.user_id) ?? []
    list.push(rr.name)
    byUser.set(rr.user_id, list)
  }

  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    name: r.name,
    email: r.email,
    roles: byUser.get(r.id) ?? [],
  }))
}

export async function listCourseInstructors(
  db: Queryable,
  key: CourseKey
): Promise<CourseStaff[]> {
  const { rows } = await db.query<CourseStaff>(
    `SELECT u.id, u.title_th AS title, u.name, u.email
     FROM course_instructors ci
     JOIN users u ON u.id = ci.user_id
     WHERE ci.course_code = $1 AND ci.course_year = $2::int AND ci.course_semester = $3::int
     ORDER BY u.name`,
    [key.code, key.year, key.semester]
  )
  return rows
}

export async function setCourseInstructors(
  db: Queryable,
  key: CourseKey,
  userIds: number[]
): Promise<void> {
  await db.query(
    `DELETE FROM course_instructors
     WHERE course_code = $1 AND course_year = $2::int AND course_semester = $3::int`,
    [key.code, key.year, key.semester]
  )
  for (const userId of userIds) {
    await assignInstructor(db, key, userId)
  }
}

export async function listCoursesForUser(
  db: Queryable,
  userId: number,
  roles: string[]
): Promise<CourseRecord[]> {
  if (roles.includes("Admin")) {
    const { rows } = await db.query<CourseRow>(
      `SELECT ${SELECT_COLS} FROM courses`
    )
    return rows.map(toRecord).sort(newestTermFirst)
  }

  const { rows } = await db.query<CourseRow>(
    `SELECT DISTINCT c.code, c.year, c.semester, c.name_th, c.name_en, c.program, c.language, c.disabled_features,
            c.graded_quiz_scale_to, c.graded_quiz_drop_lowest, c.lab_scale_to, c.lab_drop_lowest, c.project_scale_to, c.project_drop_lowest, c.created_at
     FROM courses c
     JOIN (
       SELECT course_code, course_year, course_semester FROM course_instructors WHERE user_id = $1::int
       UNION
       SELECT course_code, course_year, course_semester FROM enrollments WHERE user_id = $1::int
     ) entitled ON entitled.course_code = c.code
               AND entitled.course_year = c.year
               AND entitled.course_semester = c.semester`,
    [userId]
  )
  return rows.map(toRecord).sort(newestTermFirst)
}

// How a user is linked to one course offering: on its staff
// (course_instructors — Instructors and TAs) and/or enrolled as a student.
export async function getCourseMembership(
  db: Queryable,
  key: CourseKey,
  userId: number
): Promise<{ staff: boolean; enrolled: boolean }> {
  const params = [key.code, key.year, key.semester, userId]
  const [staff, enrolled] = await Promise.all([
    db.query(
      `SELECT 1 FROM course_instructors
       WHERE course_code = $1 AND course_year = $2::int AND course_semester = $3::int AND user_id = $4::int`,
      params
    ),
    db.query(
      `SELECT 1 FROM enrollments
       WHERE course_code = $1 AND course_year = $2::int AND course_semester = $3::int AND user_id = $4::int`,
      params
    ),
  ])
  return { staff: staff.rows.length > 0, enrolled: enrolled.rows.length > 0 }
}

export async function listCourses(db: Queryable): Promise<CourseRecord[]> {
  const { rows } = await db.query<CourseRow>(
    `SELECT ${SELECT_COLS} FROM courses`
  )
  return rows.map(toRecord).sort(newestTermFirst)
}
