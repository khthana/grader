import { NextResponse } from "next/server"
import { getDb } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { loadShortQuestionProgress } from "@/lib/graded-quizzes/grading-queue-loader"
import { findGradedQuizForCourse, gradedQuizNotFound } from "@/lib/graded-quizzes/route-helpers"

type Params = { code: string; year: string; semester: string; gid: string }

/** Staff (TA too): the short questions of the current Version, each with how many answers wait for review (#142). */
export const GET = courseRoute<Params>({ staff: true, feature: "graded-quiz" }, async (_req, auth, { gid }) => {
  const db = getDb()
  const quiz = await findGradedQuizForCourse(db, auth.course, gid)
  if (!quiz) return gradedQuizNotFound()
  return NextResponse.json({ questions: await loadShortQuestionProgress(db, quiz, new Date()) })
})
