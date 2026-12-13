import * as XLSX from "xlsx"
import { NextResponse } from "next/server"
import { getDb } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { gameReportSheets } from "@/lib/usecase-game/report"
import { loadGameReport } from "@/lib/usecase-game/report-loader"

/** The Use Case Game report as an .xlsx — sheets รายคน, จุดผิดรวม (`?scenario=` as on the page) and ประวัติรอบตรวจ (#14). */
export const GET = courseRoute({ staff: true, feature: "usecase-game" }, async (req, auth) => {
  const scenario = new URL(req.url).searchParams.get("scenario") || null
  const { report, checks } = await loadGameReport(getDb(), auth.course, scenario)
  const sheets = gameReportSheets(report, checks)

  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sheets.students), "รายคน")
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sheets.mistakes), "จุดผิดรวม")
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sheets.history), "ประวัติรอบตรวจ")
  const body: Buffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" })
  const { code, year, semester } = auth.course
  return new NextResponse(new Uint8Array(body), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="usecase-game-${code}-${year}-${semester}.xlsx"`,
    },
  })
})
