import { NextResponse } from "next/server"
import { getDb } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { safeLog } from "@/lib/logs"
import {
  claimVerify,
  getGradedQuizForCourse,
  releaseVerify,
  setVersionVerification,
} from "@/lib/graded-quizzes/repository"
import { findGradedQuizForCourse, gradedQuizNotFound } from "@/lib/graded-quizzes/route-helpers"
import { verifyAndRemember } from "@/lib/graded-quizzes/toolchain-check"
import type { VerifyReport } from "@/lib/graded-quizzes/verify"

type Params = { code: string; year: string; semester: string; gid: string }

/** Manager: "verify ใหม่" — the current Version's programs verified again, its report replaced (#141). */
export const POST = courseRoute<Params>({ manage: true, feature: "graded-quiz" }, async (_req, auth, { gid }) => {
  const db = getDb()
  const quiz = await findGradedQuizForCourse(db, auth.course, gid)
  if (!quiz) return gradedQuizNotFound()
  // One verify at a time per Version (#180): "verify ทั้งหมด" skips a quiz someone is verifying.
  const claimedAt = new Date()
  if (!(await claimVerify(db, quiz.versionId, claimedAt))) {
    return NextResponse.json({ error: "มีผู้กำลัง verify ข้อสอบนี้อยู่", reason: "verifying" }, { status: 409 })
  }
  let report: VerifyReport
  try {
    report = await verifyAndRemember(db, quiz.content)
    await setVersionVerification(db, quiz.versionId, report)
  } finally {
    await releaseVerify(db, quiz.versionId, claimedAt)
  }
  await safeLog(db, {
    actorId: auth.user.id,
    actorEmail: auth.user.email,
    action: "graded-quiz.update",
    targetId: quiz.id,
    detail: `verify version ${quiz.versionNo}: ${report.status}`,
  })
  return NextResponse.json({ gradedQuiz: await getGradedQuizForCourse(db, auth.course, quiz.id) })
})
