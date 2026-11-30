import { NextResponse } from "next/server"
import { getDb } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { safeLog } from "@/lib/logs"
import { getUserById } from "@/lib/users/repository"
import { fullName } from "@/lib/users/name"
import { clearCodeLockout } from "@/lib/graded-quizzes/lockout-repository"
import { findGradedQuizForCourse, gradedQuizNotFound } from "@/lib/graded-quizzes/route-helpers"

type Params = { code: string; year: string; semester: string; gid: string; userId: string }

/** Manager: unlock a Student locked out by wrong Access Codes — their count starts again (#137). */
export const POST = courseRoute<Params>({ manage: true, feature: "graded-quiz" }, async (_req, auth, { gid, userId }) => {
  const db = getDb()
  const quiz = await findGradedQuizForCourse(db, auth.course, gid)
  if (!quiz) return gradedQuizNotFound()
  const id = Number(userId)
  if (!Number.isInteger(id) || !(await clearCodeLockout(db, quiz.id, id))) {
    return NextResponse.json({ error: "นักศึกษาคนนี้ไม่ได้ถูกล็อก" }, { status: 404 })
  }
  const student = await getUserById(db, id)
  await safeLog(db, {
    actorId: auth.user.id,
    actorEmail: auth.user.email,
    action: "graded-quiz.unlock",
    targetId: quiz.id,
    detail: student ? `ปลดล็อก ${[student.idCode, fullName({ title: student.titleTh, name: student.name })].filter(Boolean).join(" ")}` : `ปลดล็อก ${id}`,
  })
  return NextResponse.json({ ok: true })
})
