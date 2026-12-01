import { NextResponse } from "next/server"
import { getDb, withTransaction } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { safeLog } from "@/lib/logs"
import { parseId, readJsonObject } from "@/lib/quizzes/route-helpers"
import { extendAttempt, getQuizAttempt } from "@/lib/graded-quizzes/attempt-repository"
import { MAX_EXTEND_MIN, extendRefusal, extendedDeadline, parseExtendMinutes } from "@/lib/graded-quizzes/exceptions"
import { findGradedQuizForCourse, gradedQuizNotFound } from "@/lib/graded-quizzes/route-helpers"
import { loadStudentRecord, logTime, studentLabel } from "@/lib/graded-quizzes/student-record"

type Params = { code: string; year: string; semester: string; gid: string; aid: string }

/**
 * Manager: `{ minutes }` — Extend a counted attempt (#143): its deadline moves
 * `minutes` past the deadline (or past now, once that has gone). Same attempt,
 * same answers; a timed-out one is reopened and graded again when it ends. One
 * the Student or staff submitted → 409. Answers the Student's record.
 */
export const POST = courseRoute<Params>({ manage: true, feature: "graded-quiz" }, async (req, auth, { gid, aid }) => {
  const db = getDb()
  const now = new Date()
  const quiz = await findGradedQuizForCourse(db, auth.course, gid)
  if (!quiz) return gradedQuizNotFound()
  const minutes = parseExtendMinutes(await readJsonObject(req))
  if (minutes === null) {
    return NextResponse.json({ error: `ต่อเวลาเป็นจำนวนเต็ม 1–${MAX_EXTEND_MIN} นาที` }, { status: 400 })
  }
  const id = parseId(aid)
  const attempt = id === null ? null : await getQuizAttempt(db, quiz.id, id)
  if (!attempt) return gradedQuizNotFound()
  const refusal = extendRefusal(attempt, { released: quiz.releasedAt !== null })
  if (refusal) return NextResponse.json({ error: refusal }, { status: 409 })

  const deadlineAt = extendedDeadline(attempt.deadlineAt, minutes, now)
  const extended = await withTransaction((tx) => extendAttempt(tx, attempt.id, { deadlineAt, by: auth.user.id, at: now }))
  if (!extended) return NextResponse.json({ error: "attempt นี้ถูกส่งหรือยกเลิกไปแล้ว" }, { status: 409 })

  const record = await loadStudentRecord(db, auth.course, quiz, attempt.userId, now)
  await safeLog(db, {
    actorId: auth.user.id,
    actorEmail: auth.user.email,
    action: "graded-quiz.extend",
    targetId: quiz.id,
    detail: `ต่อเวลา ${minutes} นาที ${record ? studentLabel(record.student) : attempt.userId} (attempt ${attempt.id}) ถึง ${logTime(deadlineAt)}`,
  })
  return NextResponse.json(record)
})
