import { NextResponse } from "next/server"
import { getDb } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { safeLog } from "@/lib/logs"
import { getGradedQuizForCourse, setVersionVerification } from "@/lib/graded-quizzes/repository"
import { findGradedQuizForCourse, gradedQuizNotFound } from "@/lib/graded-quizzes/route-helpers"
import { verifyAndRemember } from "@/lib/graded-quizzes/toolchain-check"

type Params = { code: string; year: string; semester: string; gid: string }

/** Manager: "verify ใหม่" — the current Version's programs verified again, its report replaced (#141). */
export const POST = courseRoute<Params>({ manage: true, feature: "graded-quiz" }, async (_req, auth, { gid }) => {
  const db = getDb()
  const quiz = await findGradedQuizForCourse(db, auth.course, gid)
  if (!quiz) return gradedQuizNotFound()
  const report = await verifyAndRemember(db, quiz.content)
  await setVersionVerification(db, quiz.versionId, report)
  await safeLog(db, {
    actorId: auth.user.id,
    actorEmail: auth.user.email,
    action: "graded-quiz.update",
    targetId: quiz.id,
    detail: `verify version ${quiz.versionNo}: ${report.status}`,
  })
  return NextResponse.json({ gradedQuiz: await getGradedQuizForCourse(db, auth.course, quiz.id) })
})
