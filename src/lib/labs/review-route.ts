// Shared front half of the manager's Lab review routes (#162). Reviewing is
// Admin / the course's Instructors only: a TA gets 403, and a Student 404 — for
// them the route doesn't exist.
import { NextResponse } from "next/server"
import type { Queryable } from "@/lib/db"
import { parseId } from "@/lib/quizzes/route-helpers"
import { getUserById } from "@/lib/users/repository"
import type { ManualItem, ManualScores } from "./manual"
import type { LabPack } from "./pack"
import type { LabDetail } from "./repository"
import { versionPack } from "./review-loader"
import { findLabForCourse, forbidden, labNotFound, type LabAuth } from "./route-helpers"
import { labViewer } from "./student-access"
import { getLabSubmission, type LabSubmissionRecord } from "./submissions"

/** The Lab for a manager, or the response to send. */
export async function resolveLabForManager(db: Queryable, auth: LabAuth, lid: string): Promise<LabDetail | NextResponse> {
  const viewer = labViewer(auth)
  if (viewer === "student") return labNotFound()
  if (viewer === null) return forbidden("ตรวจงาน Lab ได้เฉพาะผู้สอน")
  return (await findLabForCourse(db, auth.course, lid)) ?? labNotFound()
}

/** One submission of the Lab for a manager, with the pack of its Version; another Lab's / unknown → 404. */
export async function resolveSubmissionForManager(
  db: Queryable,
  auth: LabAuth,
  params: { lid: string; sid: string }
): Promise<{ lab: LabDetail; record: LabSubmissionRecord; pack: LabPack } | NextResponse> {
  const lab = await resolveLabForManager(db, auth, params.lid)
  if (lab instanceof NextResponse) return lab
  const id = parseId(params.sid)
  const record = id === null ? null : await getLabSubmission(db, lab.id, id)
  if (!record) return labNotFound()
  return { lab, record, pack: versionPack(lab, record.versionId) }
}

/** A manual score needs the submission checked first — 409 otherwise. */
export const notChecked = () =>
  NextResponse.json({ error: "งานนี้ยังตรวจอัตโนมัติไม่เสร็จ — ให้คะแนนไม่ได้" }, { status: 409 })

/** How a log names a Student: their Student ID, else their name. */
export async function studentLogName(db: Queryable, userId: number): Promise<string> {
  const user = await getUserById(db, userId)
  return user?.idCode || user?.name || `user ${userId}`
}

/** `R2 1/1, R5 2/2` — the points given, in rubric order. */
export const scoreDetail = (items: ManualItem[], scores: ManualScores) =>
  items
    .filter((i) => i.id in scores)
    .map((i) => `${i.id} ${scores[i.id]}/${i.points}`)
    .join(", ")
