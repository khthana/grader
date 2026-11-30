import { NextResponse } from "next/server"
import { getDb } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { getCountedAttempt } from "@/lib/graded-quizzes/attempt-repository"
import { listAttemptScores, settleAttempt } from "@/lib/graded-quizzes/grading-repository"
import { getVersionContent } from "@/lib/graded-quizzes/repository"
import { findGradedQuizForCourse, gradedQuizNotFound } from "@/lib/graded-quizzes/route-helpers"
import { resultFor } from "@/lib/graded-quizzes/student-view"
import { parseId } from "@/lib/quizzes/route-helpers"

type Params = { code: string; year: string; semester: string; gid: string; userId: string }

const noResult = () => NextResponse.json({ error: "ยังไม่มีผลของนักศึกษาคนนี้" }, { status: 404 })

/** Staff: one Student's graded attempt in full — their answers, the key and the scores — before release too. */
export const GET = courseRoute<Params>({ staff: true, feature: "graded-quiz" }, async (_req, auth, { gid, userId }) => {
  const db = getDb()
  const quiz = await findGradedQuizForCourse(db, auth.course, gid)
  if (!quiz) return gradedQuizNotFound()
  const id = parseId(userId)
  const stored = id === null ? null : await getCountedAttempt(db, quiz.id, id)
  if (!stored) return noResult()
  const attempt = await settleAttempt(db, stored, new Date())
  const content = await getVersionContent(db, attempt.versionId)
  const scores = attempt.gradedAt ? await listAttemptScores(db, attempt.id) : []
  const result = content && resultFor({ staff: true }, quiz, content, attempt, scores)
  return result ? NextResponse.json({ result }) : noResult()
})
