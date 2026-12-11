// Shared front half of the Lab routes Students use (#161): who may read which
// Lab and which Lab Submission, judged at the request's one `now`. A submission
// a Student is not a member of (#215: their Team's sends are theirs too) is
// "not found", exactly like one that doesn't exist.
import { NextResponse } from "next/server"
import type { Queryable } from "@/lib/db"
import { parseId } from "@/lib/quizzes/route-helpers"
import type { LabPack } from "./pack"
import { currentVersionOf, type LabDetail, type LabVersionDetail } from "./repository"
import { takesSubmissions } from "./windows"
import { findLabForCourse, forbidden, labNotFound, type LabAuth } from "./route-helpers"
import { labViewer, resolveStudentLab, studentLabWindow, type StudentLab } from "./student-access"
import { getLabSubmission, type LabSubmissionRecord } from "./submissions"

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
 * For the routes a Student sends work with (upload or GitHub, #215): the Lab
 * and its current Version while it takes work — or 403 when the window is
 * closed / not open, or the current Version's Fixtures haven't passed
 * (submissions go to the current Version; a newer one takes over only once its
 * Fixtures pass, #165).
 */
export async function resolveLabForSending(
  db: Queryable,
  auth: LabAuth,
  lid: string,
  now: Date
): Promise<{ student: StudentLab; current: LabVersionDetail } | NextResponse> {
  const student = await resolveLabForStudent(db, auth, lid, now, { notOpen: "forbidden" })
  if (student instanceof NextResponse) return student
  if (!takesSubmissions(student.state)) {
    return NextResponse.json({ error: "Lab นี้ปิดรับงานแล้ว", state: student.state }, { status: 403 })
  }
  const current = currentVersionOf(student.lab)
  if (current.fixturesStatus !== "passed") {
    return NextResponse.json({ error: "Lab นี้ยังไม่พร้อมรับงาน — รอผู้สอนตรวจ Lab", reason: "not-verified" }, { status: 403 })
  }
  return { student, current }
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
): Promise<{ lab: LabDetail; pack: LabPack; submission: LabSubmissionRecord } | NextResponse> {
  const viewer = labViewer(auth)
  if (viewer === null) return forbidden("ผู้ช่วยสอนยังดูงาน Lab ไม่ได้")
  const lab = viewer === "manager"
    ? await findLabForCourse(db, auth.course, params.lid)
    : (await resolveStudentLab(db, auth.course, auth.user.id, params.lid, now))?.lab
  const id = parseId(params.sid)
  if (!lab || id === null) return labNotFound()
  const submission = await getLabSubmission(db, lab.id, id, viewer === "student" ? auth.user.id : undefined)
  if (!submission || (viewer === "student" && !submission.members.includes(auth.user.id))) return labNotFound()
  const version = lab.versions.find((v) => v.id === submission.versionId)
  return version ? { lab, pack: version.pack, submission } : labNotFound()
}
