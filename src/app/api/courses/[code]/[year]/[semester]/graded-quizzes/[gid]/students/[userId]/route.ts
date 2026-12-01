import { NextResponse } from "next/server"
import { getDb } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { parseId } from "@/lib/quizzes/route-helpers"
import { findGradedQuizForCourse, gradedQuizNotFound } from "@/lib/graded-quizzes/route-helpers"
import { loadStudentRecord } from "@/lib/graded-quizzes/student-record"

type Params = { code: string; year: string; semester: string; gid: string; userId: string }

/** Staff: one Student's record — every attempt (voided too), Variants, answers, scores, events, Make-up (#143). */
export const GET = courseRoute<Params>({ staff: true, feature: "graded-quiz" }, async (_req, auth, { gid, userId }) => {
  const db = getDb()
  const quiz = await findGradedQuizForCourse(db, auth.course, gid)
  if (!quiz) return gradedQuizNotFound()
  const id = parseId(userId)
  const record = id === null ? null : await loadStudentRecord(db, auth.course, quiz, id, new Date())
  return record ? NextResponse.json(record) : gradedQuizNotFound()
})
