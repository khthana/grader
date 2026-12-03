import { NextResponse } from "next/server"
import { getDb } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { loadExitTicketReport, loadGradedQuizReport } from "@/lib/graded-quizzes/report-loader"
import { kindRules } from "@/lib/graded-quizzes/kind"
import { findGradedQuizForCourse, gradedQuizNotFound } from "@/lib/graded-quizzes/route-helpers"

type Params = { code: string; year: string; semester: string; gid: string }

/**
 * Staff (TA included): the Graded Quiz report (#145) — or the Exit Ticket report
 * (#198, no names) for a kind whose report is the class check; `?group=` narrows
 * it to one Group ("" = ไม่ระบุกลุ่ม).
 */
export const GET = courseRoute<Params>({ staff: true, feature: "graded-quiz" }, async (req, auth, { gid }) => {
  const db = getDb()
  const quiz = await findGradedQuizForCourse(db, auth.course, gid)
  if (!quiz) return gradedQuizNotFound()
  const group = new URL(req.url).searchParams.get("group")
  const load = kindRules(quiz.kind).classReport ? loadExitTicketReport : loadGradedQuizReport
  return NextResponse.json(await load(db, auth.course, quiz, group, new Date()))
})
