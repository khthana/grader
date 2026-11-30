import { getDb } from "@/lib/db"
import { NextResponse } from "next/server"
import { courseRoute } from "@/lib/courses/route"
import { loadSittingLive } from "@/lib/graded-quizzes/live"
import { findGradedQuizForCourse, gradedQuizNotFound } from "@/lib/graded-quizzes/route-helpers"

type Params = { code: string; year: string; semester: string; gid: string }

/**
 * Staff: the live view, polled — per Group its window, the Access Code while
 * it can be used and started / working / submitted counts, and who is locked
 * out by wrong codes (#137).
 */
export const GET = courseRoute<Params>({ staff: true, feature: "graded-quiz" }, async (_req, auth, { gid }) => {
  const db = getDb()
  const quiz = await findGradedQuizForCourse(db, auth.course, gid)
  if (!quiz) return gradedQuizNotFound()
  return NextResponse.json(await loadSittingLive(db, auth.course, quiz.id, new Date()))
})
