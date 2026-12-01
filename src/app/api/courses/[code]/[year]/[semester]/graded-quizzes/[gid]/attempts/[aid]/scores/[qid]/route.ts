import { NextResponse } from "next/server"
import { getDb } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { getQuizAttempt } from "@/lib/graded-quizzes/attempt-repository"
import { listAttemptScores, saveScoreOverride, saveShortReview, settleAttempt } from "@/lib/graded-quizzes/grading-repository"
import { findAutoQuestion, parseScoreOverride } from "@/lib/graded-quizzes/override"
import { findGradedQuizForCourse, gradedQuizNotFound } from "@/lib/graded-quizzes/route-helpers"
import { findShortQuestion, parseShortReview } from "@/lib/graded-quizzes/rubric"
import { parseId } from "@/lib/quizzes/route-helpers"
import { safeLog } from "@/lib/logs"

type Params = { code: string; year: string; semester: string; gid: string; aid: string; qid: string }

const invalid = (errors: Record<string, string>) => NextResponse.json({ error: "ข้อมูลไม่ถูกต้อง", errors }, { status: 400 })

/**
 * Score one answer of one attempt, judged against the current Version (every
 * counted attempt is regraded onto it — #144):
 * - a **short** answer — staff (TA too) review it (#142): ticked rubric ids,
 *   other points only with a reason, a comment to the Student;
 * - an **automatically scored** answer — a manager overrides it (#144):
 *   `{ points, reason }`, or `{ points: null }` to clear it.
 * Either is recorded with who made it and stands over the automatic score.
 */
export const PUT = courseRoute<Params>({ staff: true, feature: "graded-quiz" }, async (req, auth, { gid, aid, qid }) => {
  const db = getDb()
  const quiz = await findGradedQuizForCourse(db, auth.course, gid)
  if (!quiz) return gradedQuizNotFound()
  const question = findShortQuestion(quiz.content, qid) ?? findAutoQuestion(quiz.content, qid)
  if (!question) return gradedQuizNotFound()
  if (question.type !== "short" && !auth.manager) return NextResponse.json({ error: "Forbidden" }, { status: 403 })
  const attemptId = parseId(aid)
  const stored = attemptId === null ? null : await getQuizAttempt(db, quiz.id, attemptId)
  if (!stored) return gradedQuizNotFound()
  const now = new Date()
  const attempt = await settleAttempt(db, stored, now)
  if (attempt.gradedAt === null) {
    return NextResponse.json({ error: "ยังตรวจไม่ได้ — นักศึกษายังทำอยู่" }, { status: 409 })
  }
  const body = await req.json().catch(() => null)
  const at = { attemptId: attempt.id, questionId: qid }

  let detail: string
  if (question.type === "short") {
    const parsed = parseShortReview(question, body)
    if (!parsed.ok) return invalid(parsed.errors)
    if (!(await saveShortReview(db, at, parsed.review, auth.user.id, now))) return gradedQuizNotFound()
    const { points, reason } = parsed.review
    detail = `ตรวจ ${qid} (attempt ${attempt.id}): ${points}/${question.points}${reason ? ` เหตุผล: ${reason}` : ""}`
  } else {
    const parsed = parseScoreOverride(question, body)
    if (!parsed.ok) return invalid(parsed.errors)
    const before = (await listAttemptScores(db, attempt.id)).find((s) => s.questionId === qid)
    if (!before || !(await saveScoreOverride(db, at, parsed.override, auth.user.id, now))) return gradedQuizNotFound()
    detail = parsed.override
      ? `แก้คะแนน ${qid} (attempt ${attempt.id}): ${before.points ?? "-"} → ${parsed.override.points}/${question.points} เหตุผล: ${parsed.override.reason}`
      : `ล้างคะแนนที่แก้ ${qid} (attempt ${attempt.id}): กลับเป็นคะแนนอัตโนมัติ ${before.auto ?? "-"}/${question.points}`
  }
  await safeLog(db, {
    actorId: auth.user.id,
    actorEmail: auth.user.email,
    action: "graded-quiz.score",
    targetId: quiz.id,
    detail,
  })
  const score = (await listAttemptScores(db, attempt.id)).find((s) => s.questionId === qid)
  return NextResponse.json({ score })
})
