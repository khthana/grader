// A Milestone Check's Project Milestone (#219): a Graded Quiz of kind check is
// tied to exactly one Lab of its course marked as a Project Milestone, chosen
// when it is created (a re-import keeps it). The one place that reads and
// checks the choice, lists what may be chosen, and ties a copied course's
// checks to its copied Labs.
import type { Queryable } from "@/lib/db"
import type { CourseKey } from "@/lib/courses/types"
import { getLabForCourse, listLabs } from "@/lib/labs/repository"
import { isProjectMilestone } from "@/lib/labs/category"
import { kindRules, type GradedQuizKind } from "./kind"
import { listGradedQuizzes } from "./repository"

/** A Project Milestone staff may tie a check to. */
export interface MilestoneOption {
  id: number
  title: string
  weekNo: number | null
}

/** The course's Project Milestones, in Lab order. */
export async function listMilestoneOptions(db: Queryable, course: CourseKey): Promise<MilestoneOption[]> {
  return (await listLabs(db, course))
    .filter(isProjectMilestone)
    .map((l) => ({ id: l.id, title: l.title, weekNo: l.weekNo }))
}

/**
 * The Milestone a Graded Quiz of `kind` is tied to, from the request's
 * `milestoneLabId` (on create, or when staff re-tie a check): none for a kind
 * that takes none (whatever was sent); for a check, a Project Milestone of
 * this course — else the Thai reason.
 */
export async function readCheckMilestone(
  db: Queryable,
  course: CourseKey,
  kind: GradedQuizKind,
  raw: unknown
): Promise<{ ok: true; milestone: MilestoneOption | null } | { ok: false; error: string }> {
  if (!kindRules(kind).milestone) return { ok: true, milestone: null }
  const id = typeof raw === "number" && Number.isInteger(raw) && raw > 0 ? raw : null
  if (id === null) return { ok: false, error: "Milestone Check ต้องเลือก Milestone ของโปรเจกต์ 1 รายการ" }
  const lab = await getLabForCourse(db, course, id)
  if (!lab || !isProjectMilestone(lab)) return { ok: false, error: "ไม่พบ Milestone ของโปรเจกต์นี้ในรายวิชา" }
  return { ok: true, milestone: { id: lab.id, title: lab.title, weekNo: lab.weekNo } }
}

/** The Milestone Checks tied to a Lab, first created first (#220: the first decides its Milestone Deduction). */
export async function listCheckQuizzes(
  db: Queryable,
  course: CourseKey,
  labId: number
): Promise<{ id: number; maxScore: number }[]> {
  return (await listGradedQuizzes(db, course))
    .filter((q) => kindRules(q.kind).milestone && q.milestoneLabId === labId)
    .sort((a, b) => a.id - b.id)
    .map((q) => ({ id: q.id, maxScore: q.maxScore }))
}

/**
 * Course duplication: each copied check is tied to the copied Lab with the
 * same week and title as its source Milestone (`copyLabs` keeps both); one
 * with no such Lab stays untied. Run after the Graded Quizzes and Labs are copied.
 */
export async function copyCheckMilestones(db: Queryable, source: CourseKey, target: CourseKey): Promise<void> {
  const where = `course_code = $1 AND course_year = $2::int AND course_semester = $3::int`
  const { rows } = await db.query<{ quiz_key: string; milestone_lab_id: number }>(
    `SELECT quiz_key, milestone_lab_id FROM graded_quizzes WHERE ${where} AND milestone_lab_id IS NOT NULL`,
    [source.code, source.year, source.semester]
  )
  if (rows.length === 0) return
  const sourceLabs = new Map((await listLabs(db, source)).map((l) => [l.id, l]))
  const targetLabs = await listLabs(db, target)
  for (const r of rows) {
    const from = sourceLabs.get(r.milestone_lab_id)
    const to = from && targetLabs.find((l) => l.weekNo === from.weekNo && l.title === from.title)
    if (!to) continue
    await db.query(`UPDATE graded_quizzes SET milestone_lab_id = $5::int WHERE ${where} AND quiz_key = $4`, [
      target.code,
      target.year,
      target.semester,
      r.quiz_key,
      to.id,
    ])
  }
}
