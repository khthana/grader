import { NextResponse } from "next/server"
import { getDb } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { readJsonObject } from "@/lib/quizzes/route-helpers"
import { submitAttempt } from "@/lib/graded-quizzes/attempt-repository"
import { settleAttempt } from "@/lib/graded-quizzes/grading-repository"
import { resolveSittingFor, sittingForbidden, sittingResponse } from "@/lib/graded-quizzes/attempt-route"
import { submitReasonAt } from "@/lib/graded-quizzes/sitting"

type Params = { code: string; year: string; semester: string; gid: string }

/**
 * Student: submit the attempt as it stands — unanswered questions allowed.
 * After the deadline (within the grace) it counts as a timeout at the
 * deadline, and so does `{ clockRanOut: true }` — the browser's countdown
 * ending; an attempt already submitted is returned as it is. It is graded at
 * once — the score stays hidden from the Student until Result Release.
 */
export const POST = courseRoute<Params>({ feature: "graded-quiz" }, async (req, auth, { gid }) => {
  const db = getDb()
  const now = new Date()
  const sitting = await resolveSittingFor(db, auth, gid, now)
  if (sitting instanceof NextResponse) return sitting
  const { attempt } = sitting
  if (!attempt) return sittingForbidden("ยังไม่ได้เริ่มทำ")
  if (attempt.submittedAt) return sittingResponse(db, sitting, now)

  const body = await readJsonObject(req)
  const { submittedAt, reason } = submitReasonAt(attempt, now, { clockRanOut: body?.clockRanOut === true })
  await submitAttempt(db, attempt.id, submittedAt, reason)
  const graded = await settleAttempt(db, { ...attempt, submittedAt, submitReason: reason }, now)
  return sittingResponse(db, { ...sitting, attempt: graded }, now)
})
