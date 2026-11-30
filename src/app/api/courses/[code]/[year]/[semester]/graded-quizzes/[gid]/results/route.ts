import { NextResponse } from "next/server"
import { getDb } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { loadQuizResults } from "@/lib/graded-quizzes/results"
import { findGradedQuizForCourse, gradedQuizNotFound } from "@/lib/graded-quizzes/route-helpers"

type Params = { code: string; year: string; semester: string; gid: string }

/**
 * Staff: every Student's state and score per question — before Result Release
 * too (#140). Reading it grades any attempt whose deadline has passed.
 */
export const GET = courseRoute<Params>({ staff: true, feature: "graded-quiz" }, async (_req, auth, { gid }) => {
  const db = getDb()
  const quiz = await findGradedQuizForCourse(db, auth.course, gid)
  if (!quiz) return gradedQuizNotFound()
  return NextResponse.json(await loadQuizResults(db, auth.course, quiz, new Date()))
})
