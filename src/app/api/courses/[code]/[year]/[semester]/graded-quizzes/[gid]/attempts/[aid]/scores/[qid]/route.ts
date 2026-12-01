import { NextResponse } from "next/server"
import { getDb } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { getQuizAttempt } from "@/lib/graded-quizzes/attempt-repository"
import { listAttemptScores, saveShortReview, settleAttempt } from "@/lib/graded-quizzes/grading-repository"
import { findGradedQuizForCourse, gradedQuizNotFound } from "@/lib/graded-quizzes/route-helpers"
import { findShortQuestion, parseShortReview } from "@/lib/graded-quizzes/rubric"
import { parseId } from "@/lib/quizzes/route-helpers"
import { safeLog } from "@/lib/logs"

type Params = { code: string; year: string; semester: string; gid: string; aid: string; qid: string }

/**
 * Staff (TA too) review one short answer (#142): ticked rubric ids, other
 * points only with a reason, a comment to the Student. Recorded with who
 * reviewed it; its points are the question's score from then on.
 */
export const PUT = courseRoute<Params>({ staff: true, feature: "graded-quiz" }, async (req, auth, { gid, aid, qid }) => {
  const db = getDb()
  const quiz = await findGradedQuizForCourse(db, auth.course, gid)
  if (!quiz) return gradedQuizNotFound()
  // Judged against the current Version — the rubric the queue showed. (A
  // re-import that changes a rubric regrades onto the new Version — #144.)
  const question = findShortQuestion(quiz.content, qid)
  if (!question) return gradedQuizNotFound()
  const attemptId = parseId(aid)
  const stored = attemptId === null ? null : await getQuizAttempt(db, quiz.id, attemptId)
  if (!stored) return gradedQuizNotFound()
  const now = new Date()
  const attempt = await settleAttempt(db, stored, now)
  if (attempt.gradedAt === null) {
    return NextResponse.json({ error: "ยังตรวจไม่ได้ — นักศึกษายังทำอยู่" }, { status: 409 })
  }

  const body = await req.json().catch(() => null)
  const parsed = parseShortReview(question, body)
  if (!parsed.ok) return NextResponse.json({ error: "ข้อมูลไม่ถูกต้อง", errors: parsed.errors }, { status: 400 })
  if (!(await saveShortReview(db, { attemptId: attempt.id, questionId: qid }, parsed.review, auth.user.id, now))) {
    return gradedQuizNotFound()
  }
  const { points, reason } = parsed.review
  await safeLog(db, {
    actorId: auth.user.id,
    actorEmail: auth.user.email,
    action: "graded-quiz.score",
    targetId: quiz.id,
    detail: `ตรวจ ${qid} (attempt ${attempt.id}): ${points}/${question.points}${reason ? ` เหตุผล: ${reason}` : ""}`,
  })
  const score = (await listAttemptScores(db, attempt.id)).find((s) => s.questionId === qid)
  return NextResponse.json({ score })
})
