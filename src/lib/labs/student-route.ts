// Shared front half of the Lab routes Students use (#161): who may read which
// Lab and which Lab Submission, judged at the request's one `now`. Another
// Student's submission is "not found", exactly like one that doesn't exist.
import { NextResponse } from "next/server"
import type { Queryable } from "@/lib/db"
import type { CourseRecord } from "@/lib/courses/types"
import { parseId } from "@/lib/quizzes/route-helpers"
import type { LabPack } from "./pack"
import { findLabForCourse, labNotFound } from "./route-helpers"
import { labViewer, resolveStudentLab, studentLabWindow, type StudentLab } from "./student-access"
import { getLabSubmission, type LabSubmissionRecord } from "./submissions"

type LabAuth = { course: CourseRecord; user: { id: number }; staff: boolean; manager: boolean }

const forbidden = (error: string) => NextResponse.json({ error }, { status: 403 })

/**
 * For a Student-only route: the Lab as this Student sees it, or 403 (staff) /
 * 404 (unknown, or not yet open for them). Submitting asks `{ notOpen: "forbidden" }`
 * — a window not yet open refuses the upload (403) like a closed one.
 */
export async function resolveLabForStudent(
  db: Queryable,
  auth: LabAuth,
  lid: string,
  now: Date,
  opts: { notOpen?: "not-found" | "forbidden" } = {}
): Promise<StudentLab | NextResponse> {
  if (labViewer(auth) !== "student") return forbidden("ส่งงาน Lab ได้เฉพาะนักศึกษา")
  const student = await studentLabWindow(db, auth.course, auth.user.id, lid, now)
  if (!student) return labNotFound()
  if (student.state === "not-open") return opts.notOpen === "forbidden" ? forbidden("Lab นี้ยังไม่เปิดรับงาน") : labNotFound()
  return student
}

/**
 * One Lab Submission for its owner (while they can see the Lab) or a manager,
 * with the pack of the Version it was submitted to. A TA gets 403 (Labs are
 * managers' until review, #162); anyone else's submission or an unknown id → 404.
 */
export async function resolveSubmissionFor(
  db: Queryable,
  auth: LabAuth,
  params: { lid: string; sid: string },
  now: Date
): Promise<{ pack: LabPack; submission: LabSubmissionRecord } | NextResponse> {
  const viewer = labViewer(auth)
  if (viewer === null) return forbidden("ผู้ช่วยสอนยังดูงาน Lab ไม่ได้")
  const lab = viewer === "manager"
    ? await findLabForCourse(db, auth.course, params.lid)
    : (await resolveStudentLab(db, auth.course, auth.user.id, params.lid, now))?.lab
  const id = parseId(params.sid)
  if (!lab || id === null) return labNotFound()
  const submission = await getLabSubmission(db, lab.id, id)
  if (!submission || (viewer === "student" && submission.userId !== auth.user.id)) return labNotFound()
  const version = lab.versions.find((v) => v.id === submission.versionId)
  return version ? { pack: version.pack, submission } : labNotFound()
}
