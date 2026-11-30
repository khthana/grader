import { NextResponse } from "next/server"
import { getDb } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { readJsonObject } from "@/lib/quizzes/route-helpers"
import { parseAnswer } from "@/lib/graded-quizzes/answers"
import { saveAttemptAnswers } from "@/lib/graded-quizzes/attempt-repository"
import { resolveSittingFor, sittingForbidden } from "@/lib/graded-quizzes/attempt-route"
import { getVersionContent } from "@/lib/graded-quizzes/repository"
import { gradedQuizNotFound } from "@/lib/graded-quizzes/route-helpers"
import { canSaveAnswer } from "@/lib/graded-quizzes/sitting"

type Params = { code: string; year: string; semester: string; gid: string; qid: string }

/**
 * Student: `{ answer }` for one question (null clears it). Every save is
 * checked against the attempt's deadline on the server — already clamped to
 * the window's close — with 10 seconds of grace for the network.
 */
export const PUT = courseRoute<Params>({ feature: "graded-quiz" }, async (req, auth, { gid, qid }) => {
  const db = getDb()
  const now = new Date()
  const sitting = await resolveSittingFor(db, auth, gid, now)
  if (sitting instanceof NextResponse) return sitting
  const { attempt } = sitting
  if (!attempt) return sittingForbidden("ยังไม่ได้เริ่มทำ")
  if (!canSaveAnswer(attempt, now)) return sittingForbidden("หมดเวลาหรือส่งแล้ว บันทึกคำตอบไม่ได้")

  const content = await getVersionContent(db, attempt.versionId)
  const question = content?.sections.flatMap((s) => s.questions).find((q) => q.id === qid)
  if (!question) return gradedQuizNotFound()

  const body = await readJsonObject(req)
  if (!body || !("answer" in body)) return NextResponse.json({ error: "Invalid body" }, { status: 400 })
  const parsed = parseAnswer(question, body.answer)
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })

  const answers = { ...attempt.answers }
  if (parsed.answer === null) delete answers[qid]
  else answers[qid] = parsed.answer
  if (!(await saveAttemptAnswers(db, attempt.id, answers))) return sittingForbidden("ส่งแล้ว บันทึกคำตอบไม่ได้")
  return NextResponse.json({ savedAt: now.toISOString() })
})
