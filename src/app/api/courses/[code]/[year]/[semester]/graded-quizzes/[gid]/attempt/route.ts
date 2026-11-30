import { NextResponse } from "next/server"
import { getDb, withTransaction } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { readJsonObject } from "@/lib/quizzes/route-helpers"
import { startAttempt } from "@/lib/graded-quizzes/attempt-repository"
import { resolveSittingFor, sittingForbidden, sittingResponse } from "@/lib/graded-quizzes/attempt-route"
import { timePerPerson } from "@/lib/graded-quizzes/repository"
import { accessCodeMatches, deadlineFor } from "@/lib/graded-quizzes/sitting"
import { firstVariantMap } from "@/lib/graded-quizzes/student-view"

type Params = { code: string; year: string; semester: string; gid: string }

/** Student: the sitting — their window's state, their status and their attempt (Student View). */
export const GET = courseRoute<Params>({ feature: "graded-quiz" }, async (_req, auth, { gid }) => {
  const db = getDb()
  const now = new Date()
  const sitting = await resolveSittingFor(db, auth, gid, now)
  if (sitting instanceof NextResponse) return sitting
  return sittingResponse(db, sitting, now)
})

/**
 * Student: `{ code }` — start the attempt while their window is open; the
 * clock starts now and the deadline is min(now + time per person, window
 * close). A Student who already started gets the same attempt back.
 */
export const POST = courseRoute<Params>({ feature: "graded-quiz" }, async (req, auth, { gid }) => {
  const db = getDb()
  const now = new Date()
  const sitting = await resolveSittingFor(db, auth, gid, now)
  if (sitting instanceof NextResponse) return sitting
  if (sitting.attempt) return sittingResponse(db, sitting, now)

  if (sitting.state !== "open" || !sitting.window) return sittingForbidden("หน้าต่างสอบปิดแล้ว เริ่มทำไม่ได้")
  const body = await readJsonObject(req)
  if (!accessCodeMatches(sitting.window.accessCode, body?.code)) {
    return sittingForbidden("รหัสเข้าสอบไม่ถูกต้อง", "wrong-code")
  }

  const { quiz, window } = sitting
  const { attempt, started } = await withTransaction((tx) =>
    startAttempt(tx, {
      gradedQuizId: quiz.id,
      userId: auth.user.id,
      versionId: quiz.versionId,
      startedAt: now,
      deadlineAt: deadlineFor(now, timePerPerson(quiz), window.closesAt),
      variantMap: firstVariantMap(quiz.content),
    })
  )
  return sittingResponse(db, { ...sitting, attempt }, now, started ? 201 : 200)
})
