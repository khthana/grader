import { NextResponse } from "next/server"
import { getDb } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { readJsonObject } from "@/lib/quizzes/route-helpers"
import { resolveSittingFor, sittingForbidden } from "@/lib/graded-quizzes/attempt-route"
import { recordAttemptEvent } from "@/lib/graded-quizzes/event-repository"
import { parseStudentEvent } from "@/lib/graded-quizzes/events"
import { findQuestion, getVersionContent } from "@/lib/graded-quizzes/repository"
import { attemptStatus } from "@/lib/graded-quizzes/sitting"
import { kindRules } from "@/lib/graded-quizzes/kind"

type Params = { code: string; year: string; semester: string; gid: string }

/**
 * Student: note an Attempt Event on their own attempt while it is not yet
 * submitted — `{ kind: "paste_blocked", questionId }` or `{ kind: "visibility" }`.
 * The time is the server's. Noted for staff to weigh; never changes a score.
 */
export const POST = courseRoute<Params>({ feature: "graded-quiz" }, async (req, auth, { gid }) => {
  const db = getDb()
  const now = new Date()
  const sitting = await resolveSittingFor(db, auth, gid, now)
  if (sitting instanceof NextResponse) return sitting
  const { attempt } = sitting
  if (!attempt) return sittingForbidden("ยังไม่ได้เริ่มทำ")
  if (attemptStatus(attempt, now).submitted) return sittingForbidden("ส่งแล้ว")
  // No paste blocking or window-switch notes on a kind without them (the Exit Ticket, #196).
  if (!kindRules(sitting.quiz.kind).antiCheat) return sittingForbidden("ไม่บันทึกเหตุการณ์นี้")

  const parsed = parseStudentEvent(await readJsonObject(req))
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
  const { event } = parsed
  if (event.kind === "paste_blocked") {
    const question = findQuestion(await getVersionContent(db, attempt.versionId), event.detail.questionId)
    if (!question) return NextResponse.json({ error: "ไม่มีข้อนี้" }, { status: 400 })
  }
  await recordAttemptEvent(db, {
    gradedQuizId: sitting.quiz.id,
    userId: auth.user.id,
    attemptId: attempt.id,
    kind: event.kind,
    at: now,
    detail: event.detail,
  })
  return NextResponse.json({ at: now.toISOString() }, { status: 201 })
})
