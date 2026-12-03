import * as XLSX from "xlsx"
import { NextResponse } from "next/server"
import { getDb } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { gradedQuizReportSheets } from "@/lib/graded-quizzes/report"
import { loadExitTicketCsv, loadGradedQuizReport } from "@/lib/graded-quizzes/report-loader"
import { kindRules } from "@/lib/graded-quizzes/kind"
import { findGradedQuizForCourse, gradedQuizNotFound } from "@/lib/graded-quizzes/route-helpers"

type Params = { code: string; year: string; semester: string; gid: string }

/**
 * The Graded Quiz report as an .xlsx (#145) — sheets รายคน and รายข้อ; `?group=`
 * as the report. An Exit Ticket (`kindRules#classReport`, #198) exports a CSV of
 * every enrolled Student's answers instead.
 */
export const GET = courseRoute<Params>({ staff: true, feature: "graded-quiz" }, async (req, auth, { gid }) => {
  const db = getDb()
  const quiz = await findGradedQuizForCourse(db, auth.course, gid)
  if (!quiz) return gradedQuizNotFound()
  if (kindRules(quiz.kind).classReport) {
    return new NextResponse(await loadExitTicketCsv(db, auth.course, quiz, new Date()), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="exit-ticket-${quiz.id}.csv"`,
        "X-Content-Type-Options": "nosniff",
      },
    })
  }
  const group = new URL(req.url).searchParams.get("group")
  const sheets = gradedQuizReportSheets(await loadGradedQuizReport(db, auth.course, quiz, group, new Date()))

  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sheets.students), "รายคน")
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sheets.questions), "รายข้อ")
  const body: Buffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" })
  return new NextResponse(new Uint8Array(body), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="graded-quiz-${quiz.id}-report.xlsx"`,
    },
  })
})
