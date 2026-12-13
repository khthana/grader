import { NextResponse } from "next/server"
import { getDb } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { loadGameReport } from "@/lib/usecase-game/report-loader"

/** The Use Case Game report (#14; staff, TA reads). `?scenario=` narrows the class's mistakes. */
export const GET = courseRoute({ staff: true, feature: "usecase-game" }, async (req, auth) => {
  const scenario = new URL(req.url).searchParams.get("scenario") || null
  const { report } = await loadGameReport(getDb(), auth.course, scenario)
  return NextResponse.json(report)
})
