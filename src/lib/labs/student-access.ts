// Lab visibility for Students (#161): a Student sees a Lab once their window
// has opened — their current Group's Lab Window, or their Lab Extension when
// they have one (#164, `extensions.ts#labWindowFor`) — whatever the Lab's Week
// label or Released Week says. Anything else is "not found", the same as an
// unknown id.
import type { Queryable } from "@/lib/db"
import type { CourseKey } from "@/lib/courses/types"
import { studentGroupKey } from "@/lib/quizzes/quiz-access"
import { currentVersionOf, listLabs, type LabDetail } from "./repository"
import { getEffectiveExtension, labWindowFor, listStudentEffectiveExtensions } from "./extensions"
import { findLabForCourse } from "./route-helpers"
import { getTeamOf } from "@/lib/teams/repository"
import { getGitHub } from "@/lib/github/client"
import { tagBanner, type TagBanner } from "./tag-banner"
import { isGitHubPack } from "./pack"
import { listLabSubmissions, type LabSubmissionSummary } from "./submissions"
import { deductionForStudent, labPageForStudent, type StudentLabPage } from "./student-view"
import { milestoneDeductions, versionPack } from "./review-loader"
import { listManualReviews } from "./manual-repository"
import { labSubmissionScore } from "./scores"
import { labWindowState, listGroupLabWindows, listLabWindows, type LabWindow, type LabWindowState } from "./windows"

/**
 * Who a viewer is to the Labs of a course (#161): a manager (Instructor/Admin
 * of it) sees and runs every Lab; a Student only what their window shows; a TA
 * nothing yet (#162 brings review). The one place that rule is written.
 */
export function labViewer(access: { staff: boolean; manager: boolean }): "manager" | "student" | null {
  if (access.manager) return "manager"
  return access.staff ? null : "student"
}

export interface StudentLab {
  lab: LabDetail
  /** The window they are judged by: their Extension, else their current Group's. */
  window: LabWindow | null
  state: LabWindowState
}

/** The Lab named by `lid` with this Student's window at `now` — opened or not; null when not enrolled or unknown. */
export async function studentLabWindow(
  db: Queryable,
  course: CourseKey,
  userId: number,
  lid: string,
  now: Date
): Promise<StudentLab | null> {
  const groupKey = await studentGroupKey(db, course, userId)
  if (groupKey === null) return null
  const lab = await findLabForCourse(db, course, lid)
  if (!lab) return null
  const groupWindow = (await listLabWindows(db, lab.id)).find((w) => w.groupKey === groupKey) ?? null
  // Their Team's Extension (#218), else their own.
  const { window } = labWindowFor(groupWindow, await getEffectiveExtension(db, course, lab, userId), groupKey)
  return { lab, window, state: labWindowState(window, now) }
}

/** The Lab named by `lid` as this Student may see it at `now` (its window has opened), or null. */
export async function resolveStudentLab(
  db: Queryable,
  course: CourseKey,
  userId: number,
  lid: string,
  now: Date
): Promise<StudentLab | null> {
  const student = await studentLabWindow(db, course, userId, lid, now)
  return student && student.state !== "not-open" ? student : null
}

/** A Lab's page for this Student: what to upload (the current Version's files), their window, their submissions. */
export async function studentLabPage(
  db: Queryable,
  course: CourseKey,
  student: StudentLab,
  userId: number
): Promise<StudentLabPage> {
  const { lab, window, state } = student
  const pack = currentVersionOf(lab).pack
  // A GitHub Lab shows the Student's Team and its repository (#215).
  const team = isGitHubPack(pack) ? await getTeamOf(db, course, userId) : null
  const submissions = await listLabSubmissions(db, lab.id, userId)
  // A Milestone's deduction is read only once its results are released (#220).
  const deductions = lab.releasedAt === null ? null : await milestoneDeductions(db, course, lab, { userId })
  return labPageForStudent(
    lab,
    pack,
    window,
    state,
    submissions,
    team && { teamNo: team.teamNo, repository: team.repository },
    deductions && deductionForStudent(lab.releasedAt, deductions.of(userId), await countedScore(db, lab, submissions[0]))
  )
}

/**
 * The tag banner on a GitHub Milestone's page (#217): the Team's tag looked up
 * once, when the page loads — never polled, no background job. Only while the
 * Student can send, their Team has a repository and GitHub answers: a GitHub
 * error hides it and the page loads as usual.
 */
export async function studentTagBanner(
  db: Queryable,
  course: CourseKey,
  student: StudentLab,
  userId: number
): Promise<TagBanner | null> {
  const { lab, state } = student
  const pack = currentVersionOf(lab).pack
  if (!isGitHubPack(pack) || (state !== "open" && state !== "late")) return null
  const repository = (await getTeamOf(db, course, userId))?.repository
  if (!repository) return null
  let tagSha: string | null
  try {
    tagSha = await getGitHub().resolveTag(repository.owner, repository.name, pack.github.tagName)
  } catch {
    return null
  }
  const [counted] = await listLabSubmissions(db, lab.id, userId)
  return tagBanner(pack.github.tagName, tagSha, counted?.commit?.sha ?? null)
}

export interface StudentLabItem {
  id: number
  title: string
  weekNo: number | null
  state: LabWindowState
  dueAt: string | null
  closesAt: string | null
  /** Their Counted Lab Submission's automatic score; null when none or not yet checked. */
  autoTotal: number | null
  submitted: boolean
}

/** The Labs this Student sees at `now` — [] when not enrolled. */
export async function listStudentLabs(db: Queryable, course: CourseKey, userId: number, now: Date): Promise<StudentLabItem[]> {
  const groupKey = await studentGroupKey(db, course, userId)
  if (groupKey === null) return []
  const labs = await listLabs(db, course)
  const labIds = labs.map((l) => l.id)
  const windows = await listGroupLabWindows(db, labIds, groupKey)
  const extensions = await listStudentEffectiveExtensions(db, course, labs, userId)
  const items: StudentLabItem[] = []
  for (const lab of labs) {
    const { window } = labWindowFor(windows.get(lab.id) ?? null, extensions.get(lab.id) ?? null, groupKey)
    const state = labWindowState(window, now)
    if (state === "not-open") continue
    const [counted] = await listLabSubmissions(db, lab.id, userId)
    items.push({
      id: lab.id,
      title: lab.title,
      weekNo: lab.weekNo,
      state,
      dueAt: window?.dueAt?.toISOString() ?? null,
      closesAt: window?.closesAt?.toISOString() ?? null,
      autoTotal: counted?.autoTotal ?? null,
      submitted: !!counted,
    })
  }
  return items
}

/** The Counted Lab Submission's points after its Pack Penalties (null: none, or not checked). */
async function countedScore(db: Queryable, lab: LabDetail, counted: LabSubmissionSummary | undefined): Promise<number | null> {
  if (!counted) return null
  const scores = (await listManualReviews(db, [counted.id])).get(counted.id)?.scores ?? {}
  const pack = versionPack(lab, counted.versionId)
  return labSubmissionScore({ status: counted.status, autoTotal: counted.autoTotal, penalties: counted.penalties, pack, scores }).earned
}
