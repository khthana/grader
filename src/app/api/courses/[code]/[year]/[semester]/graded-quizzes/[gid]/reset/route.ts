import { NextResponse } from "next/server"
import { getDb, withTransaction } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { safeLog } from "@/lib/logs"
import { readJsonObject } from "@/lib/quizzes/route-helpers"
import { findGradedQuizForCourse, gradedQuizNotFound } from "@/lib/graded-quizzes/route-helpers"
import { gradedResetSummary, resetGradedQuiz } from "@/lib/graded-quizzes/reset"
import { resetLogDetail, resetRefusal } from "@/lib/reset/confirm"

type Params = { code: string; year: string; semester: string; gid: string }

/** Manager: what a Reset would delete — who would lose their work, and whether it is refused (released). */
export const GET = courseRoute<Params>({ manage: true, feature: "graded-quiz" }, async (_req, auth, { gid }) => {
  const db = getDb()
  const quiz = await findGradedQuizForCourse(db, auth.course, gid)
  if (!quiz) return gradedQuizNotFound()
  return NextResponse.json(await gradedResetSummary(db, quiz.id))
})

/**
 * Manager: Reset (ล้างการทดสอบ, #205) — `{ confirmTitle? }`, the title needed
 * once anyone has an attempt (`lib/reset/confirm.ts`); else 409 with the summary.
 * Refused (409) while results are released. All in one transaction, the quiz row locked.
 */
export const POST = courseRoute<Params>({ manage: true, feature: "graded-quiz" }, async (req, auth, { gid }) => {
  const db = getDb()
  const quiz = await findGradedQuizForCourse(db, auth.course, gid)
  if (!quiz) return gradedQuizNotFound()
  const body = (await readJsonObject(req)) ?? {}

  const result = await withTransaction(async (tx) => {
    const summary = await gradedResetSummary(tx, quiz.id)
    const refused = resetRefusal(summary, body.confirmTitle)
    if (refused) return { refused, summary, windows: 0 }
    return { refused: null, summary, ...(await resetGradedQuiz(tx, quiz.id)) }
  })
  if (result.refused) return NextResponse.json({ error: result.refused, ...result.summary }, { status: 409 })

  await safeLog(db, {
    actorId: auth.user.id,
    actorEmail: auth.user.email,
    action: "graded-quiz.reset",
    targetId: quiz.id,
    detail: resetLogDetail(result.summary.students, `ล้างเวลาเปิด–ปิด ${result.windows} กลุ่ม, สอบย้อนหลังและการล็อกรหัส`),
  })
  return NextResponse.json(result.summary)
})
