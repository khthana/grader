// Shared front half of the Graded Attempt routes (#136): who may sit which
// Graded Quiz, judged on the server at the request's one `now`, and the one
// response a Student gets — shaped by the Student View only.
import { NextResponse } from "next/server"
import type { Queryable } from "@/lib/db"
import type { CourseRecord } from "@/lib/courses/types"
import { gradedQuizNotFound } from "./route-helpers"
import { listAttemptScores } from "./grading-repository"
import { getVersionContent } from "./repository"
import { resolveStudentSitting, type StudentSitting } from "./student-access"
import { sittingForStudent } from "./student-view"

type StudentAuth = { course: CourseRecord; user: { id: number }; staff: boolean }

export const sittingForbidden = (error: string, reason?: string, extra: Record<string, unknown> = {}) =>
  NextResponse.json({ error, ...(reason ? { reason } : {}), ...extra }, { status: 403 })

/** The sitting as this Student may see it, or the error response (403 staff, 404 not visible). */
export async function resolveSittingFor(
  db: Queryable,
  auth: StudentAuth,
  gid: string,
  now: Date
): Promise<StudentSitting | NextResponse> {
  if (auth.staff) return sittingForbidden("ผู้สอนใช้หน้าตัวอย่างแทนการทำแบบทดสอบย่อย")
  return (await resolveStudentSitting(db, auth.course, auth.user.id, gid, now)) ?? gradedQuizNotFound()
}

/** The response a Student gets about one sitting — shaped by the Student View only. */
export async function sittingResponse(db: Queryable, sitting: StudentSitting, now: Date, status = 200) {
  const { attempt } = sitting
  const content = attempt ? await getVersionContent(db, attempt.versionId) : null
  const scores = attempt?.gradedAt ? await listAttemptScores(db, attempt.id) : []
  return NextResponse.json(sittingForStudent(sitting, content, scores, now), { status })
}
