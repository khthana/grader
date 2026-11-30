import { NextResponse } from "next/server"
import { getDb } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { readJsonObject } from "@/lib/quizzes/route-helpers"
import { safeLog } from "@/lib/logs"
import { loadReleaseState } from "@/lib/graded-quizzes/release"
import { setGradedQuizReleased } from "@/lib/graded-quizzes/repository"
import { findGradedQuizForCourse, gradedQuizNotFound } from "@/lib/graded-quizzes/route-helpers"

type Params = { code: string; year: string; semester: string; gid: string }

/** Staff: whether the results are released, and what releasing now would warn about (#140). */
export const GET = courseRoute<Params>({ staff: true, feature: "graded-quiz" }, async (_req, auth, { gid }) => {
  const db = getDb()
  const quiz = await findGradedQuizForCourse(db, auth.course, gid)
  if (!quiz) return gradedQuizNotFound()
  return NextResponse.json(await loadReleaseState(db, quiz, new Date()))
})

/**
 * Manager: `{ released }` — release the results to every Student at once, or
 * take them back. Never blocked; the response carries the warnings.
 */
export const PUT = courseRoute<Params>({ manage: true, feature: "graded-quiz" }, async (req, auth, { gid }) => {
  const db = getDb()
  const now = new Date()
  const quiz = await findGradedQuizForCourse(db, auth.course, gid)
  if (!quiz) return gradedQuizNotFound()
  const body = await readJsonObject(req)
  if (typeof body?.released !== "boolean") {
    return NextResponse.json({ error: "released ต้องเป็น true/false" }, { status: 400 })
  }
  // Releasing again keeps the first release time; an unchanged state writes and logs nothing.
  const releasedAt = body.released ? (quiz.releasedAt ?? now.toISOString()) : null
  const state = await loadReleaseState(db, { ...quiz, releasedAt }, now)
  if (releasedAt === quiz.releasedAt) return NextResponse.json(state)
  await setGradedQuizReleased(db, quiz.id, releasedAt === null ? null : now)
  const overridden = body.released && state.warnings.length > 0 ? ` (คำเตือน: ${state.warnings.join(", ")})` : ""
  await safeLog(db, {
    actorId: auth.user.id,
    actorEmail: auth.user.email,
    action: "graded-quiz.release",
    targetId: quiz.id,
    detail: `${body.released ? "ประกาศผล" : "ยกเลิกประกาศผล"}${overridden}`,
  })
  return NextResponse.json(state)
})
