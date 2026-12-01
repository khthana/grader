import { NextResponse } from "next/server"
import { getDb, withTransaction } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { safeLog } from "@/lib/logs"
import { parseId, readJsonObject } from "@/lib/quizzes/route-helpers"
import { getQuizAttempt, voidAttempt } from "@/lib/graded-quizzes/attempt-repository"
import { parseVoidReason } from "@/lib/graded-quizzes/exceptions"
import { findGradedQuizForCourse, gradedQuizNotFound } from "@/lib/graded-quizzes/route-helpers"
import { loadStudentRecord, studentLabel } from "@/lib/graded-quizzes/student-record"

type Params = { code: string; year: string; semester: string; gid: string; aid: string }

/**
 * Manager: `{ reason }` — Void a counted attempt (#143): kept for staff, never
 * counted, never shown to the Student. The Student then has no counted attempt
 * (their window, if still open, lets them sit again; else a Make-up). Answers
 * the Student's record.
 */
export const POST = courseRoute<Params>({ manage: true, feature: "graded-quiz" }, async (req, auth, { gid, aid }) => {
  const db = getDb()
  const now = new Date()
  const quiz = await findGradedQuizForCourse(db, auth.course, gid)
  if (!quiz) return gradedQuizNotFound()
  const parsed = parseVoidReason(await readJsonObject(req))
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
  const id = parseId(aid)
  const attempt = id === null ? null : await getQuizAttempt(db, quiz.id, id)
  if (!attempt) return gradedQuizNotFound()
  const voided = await withTransaction((tx) => voidAttempt(tx, attempt.id, { reason: parsed.reason, by: auth.user.id, at: now }))
  if (!voided) return gradedQuizNotFound()

  const record = await loadStudentRecord(db, auth.course, quiz, attempt.userId, now)
  await safeLog(db, {
    actorId: auth.user.id,
    actorEmail: auth.user.email,
    action: "graded-quiz.void",
    targetId: quiz.id,
    detail: `ยกเลิก attempt ${attempt.id} ของ ${record ? studentLabel(record.student) : attempt.userId} เหตุผล: ${parsed.reason}`,
  })
  return NextResponse.json(record)
})
