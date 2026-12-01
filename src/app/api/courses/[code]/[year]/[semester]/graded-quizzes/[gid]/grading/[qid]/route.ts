import { NextResponse } from "next/server"
import { getDb } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { loadGradingQueue } from "@/lib/graded-quizzes/grading-queue-loader"
import { findGradedQuizForCourse, gradedQuizNotFound } from "@/lib/graded-quizzes/route-helpers"

type Params = { code: string; year: string; semester: string; gid: string; qid: string }

/**
 * Staff (TA too): the review queue of one short question (#142) — every graded
 * answer to it, without names unless `?names=1`. 404 for a question that isn't
 * a short question of the current Version.
 */
export const GET = courseRoute<Params>({ staff: true, feature: "graded-quiz" }, async (req, auth, { gid, qid }) => {
  const db = getDb()
  const quiz = await findGradedQuizForCourse(db, auth.course, gid)
  if (!quiz) return gradedQuizNotFound()
  const showNames = req.nextUrl.searchParams.get("names") === "1"
  const queue = await loadGradingQueue(db, auth.course, quiz, qid, { showNames }, new Date())
  return queue ? NextResponse.json(queue) : gradedQuizNotFound()
})
