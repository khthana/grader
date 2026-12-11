// Reads what the manager's review of a Lab shows (#162): the class table and
// one Student's review page. The shaping is `review.ts`; callers have found the
// Lab for the course and checked the viewer is its manager.
import type { Queryable } from "@/lib/db"
import type { CourseKey } from "@/lib/courses/types"
import { listLiveRoster } from "@/lib/graded-quizzes/live"
import { manualItems, type ManualItem } from "./manual"
import { listManualHistory, listManualReviews } from "./manual-repository"
import type { LabPack } from "./pack"
import { currentVersionOf, type LabDetail } from "./repository"
import { listEffectiveExtensions } from "./extensions"
import { reviewRows, studentReview, type ReviewRow, type StudentReview } from "./review"
import { getLabSubmission, listCountedSubmissions, listLabSubmissions, listSubmissionResults } from "./submissions"

/** The pack of one of the Lab's Versions — a submission's Version always exists (FK). */
export function versionPack(lab: LabDetail, versionId: number): LabPack {
  const version = lab.versions.find((v) => v.id === versionId)
  if (!version) throw new Error(`Lab ${lab.id} has no Version ${versionId}`)
  return version.pack
}

export interface LabReview {
  /** The current Version's manual items (the bulk button gives these). */
  items: ManualItem[]
  rows: ReviewRow[]
}

export async function loadLabReview(db: Queryable, course: CourseKey, lab: LabDetail): Promise<LabReview> {
  const roster = await listLiveRoster(db, course)
  const counted = await listCountedSubmissions(db, lab.id)
  const reviews = await listManualReviews(
    db,
    [...counted.values()].map((s) => s.id)
  )
  return {
    items: manualItems(currentVersionOf(lab).pack),
    rows: reviewRows(roster, counted, (id) => versionPack(lab, id), reviews, new Set((await listEffectiveExtensions(db, course, lab)).keys())),
  }
}

/**
 * One Student's review page, on submission `sid` (null = their Counted one).
 * Null when they aren't on the roster or `sid` isn't one of theirs for this Lab.
 */
export async function loadStudentReview(
  db: Queryable,
  course: CourseKey,
  lab: LabDetail,
  userId: number,
  sid: number | null
): Promise<StudentReview | null> {
  const roster = await listLiveRoster(db, course)
  const student = roster.find((r) => r.userId === userId)
  if (!student) return null
  const submissions = await listLabSubmissions(db, lab.id, userId)
  const selectedId = sid ?? submissions[0]?.id ?? null
  if (sid !== null && !submissions.some((s) => s.id === sid)) return null
  const record = selectedId === null ? null : await getLabSubmission(db, lab.id, selectedId, userId)
  return studentReview({
    student,
    roster,
    submissions,
    record,
    pack: record ? versionPack(lab, record.versionId) : null,
    reviews: await listManualReviews(
      db,
      submissions.map((s) => s.id)
    ),
    results: await listSubmissionResults(db, lab.id, userId),
    history: record ? await listManualHistory(db, record.id) : [],
  })
}
