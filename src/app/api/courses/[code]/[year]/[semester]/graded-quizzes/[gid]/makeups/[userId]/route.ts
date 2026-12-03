import { NextResponse } from "next/server"
import { getDb, withTransaction } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { safeLog } from "@/lib/logs"
import { parseId, readJsonObject } from "@/lib/quizzes/route-helpers"
import { getCountedAttempt } from "@/lib/graded-quizzes/attempt-repository"
import { mergeMakeup } from "@/lib/graded-quizzes/exceptions"
import { getMakeup, saveMakeup } from "@/lib/graded-quizzes/makeup-repository"
import { findGradedQuizForCourse, gradedQuizNotFound, toolchainChanged } from "@/lib/graded-quizzes/route-helpers"
import { loadStudentRecord, logTime, studentLabel } from "@/lib/graded-quizzes/student-record"
import { canOpenSitting } from "@/lib/graded-quizzes/verify-status"
import { checkToolchainForOpening } from "@/lib/graded-quizzes/toolchain-check"
import { NO_TOOLCHAIN_CHECK } from "@/lib/graded-quizzes/toolchain"
import { kindRules } from "@/lib/graded-quizzes/kind"

type Params = { code: string; year: string; semester: string; gid: string; userId: string }

const hasCountedAttempt = () =>
  NextResponse.json(
    { error: "นักศึกษาคนนี้มี attempt ที่นับคะแนนอยู่ — ยกเลิก (Void) ก่อนจึงให้สอบย้อนหลังได้", reason: "counted-attempt" },
    { status: 409 }
  )

/**
 * Manager: `{ opensAt?, closesAt?, reason? }` — give (or change) a Student's
 * Make-up Sitting (#143): their own window and Access Code, replacing their
 * Group's (`exceptions.ts#mergeMakeup`). Refused (409) while they have a
 * counted attempt — checked in the same transaction that saves it, so a
 * running Make-up attempt is never moved under them — and when it would open
 * on a Version not verified (#141) or verified on another compiler / Valgrind
 * (#179 — `reason: "toolchain-changed"`). Answers the Student's record, with a
 * `warning` when it opened on another image or with the Verifier down. A kind
 * without Make-ups (the Exit Ticket, `kindRules`, #196) is refused (409).
 */
export const PUT = courseRoute<Params>({ manage: true, feature: "graded-quiz" }, async (req, auth, { gid, userId }) => {
  const db = getDb()
  const now = new Date()
  const quiz = await findGradedQuizForCourse(db, auth.course, gid)
  if (!quiz) return gradedQuizNotFound()
  const rules = kindRules(quiz.kind)
  if (!rules.makeUps) {
    return NextResponse.json(
      { error: `${rules.label} ไม่มีการสอบย้อนหลัง`, reason: "no-makeups" },
      { status: 409 }
    )
  }
  const id = parseId(userId)
  const before = id === null ? null : await loadStudentRecord(db, auth.course, quiz, id, now)
  if (id === null || !before) return gradedQuizNotFound()

  const stored = await getMakeup(db, quiz.id, id)
  const merged = mergeMakeup(await readJsonObject(req), { stored, now })
  if (!merged.ok) return NextResponse.json({ error: merged.error }, { status: 400 })
  const { makeup } = merged
  const opens = makeup.accessCode !== stored?.accessCode
  if (!canOpenSitting(quiz.verifyStatus) && opens) {
    return NextResponse.json(
      { error: "ข้อสอบ Version นี้ยัง verify ไม่ผ่าน — เปิดสอบย้อนหลังไม่ได้", verifyStatus: quiz.verifyStatus },
      { status: 409 }
    )
  }
  const toolchain = opens ? await checkToolchainForOpening(db, quiz, now) : NO_TOOLCHAIN_CHECK
  if (toolchain.refused) return toolchainChanged(toolchain.error)
  const saved = await withTransaction(async (tx) => {
    if (await getCountedAttempt(tx, quiz.id, id)) return false
    await saveMakeup(tx, quiz.id, id, makeup, { by: auth.user.id, at: now })
    return true
  })
  if (!saved) return hasCountedAttempt()

  await safeLog(db, {
    actorId: auth.user.id,
    actorEmail: auth.user.email,
    action: "graded-quiz.makeup",
    targetId: quiz.id,
    detail: `สอบย้อนหลัง ${studentLabel(before.student)} ${logTime(makeup.opensAt)}–${logTime(makeup.closesAt)} เหตุผล: ${makeup.reason}`,
  })
  const record = await loadStudentRecord(db, auth.course, quiz, id, now)
  return NextResponse.json(toolchain.warning ? { ...record, warning: toolchain.warning } : record)
})
