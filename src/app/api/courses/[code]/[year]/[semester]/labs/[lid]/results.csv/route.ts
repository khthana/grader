import { NextResponse } from "next/server"
import { currentVersionOf } from "@/lib/labs/repository"
import { getDb } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { labResultsCsv, loadLabResults } from "@/lib/labs/results"
import { resolveLabForManager } from "@/lib/labs/review-route"

type Params = { code: string; year: string; semester: string; lid: string }

/**
 * One Lab's results as CSV (#163) — a row per Student, released or not.
 * Manager only (TA 403, Student 404), like the review it comes from.
 */
export const GET = courseRoute<Params>({ feature: "lab" }, async (_req, auth, { lid }) => {
  const db = getDb()
  const lab = await resolveLabForManager(db, auth, lid)
  if (lab instanceof NextResponse) return lab
  const csv = labResultsCsv(currentVersionOf(lab).pack, await loadLabResults(db, auth.course, lab))
  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="lab-${lab.id}-results.csv"`,
      "X-Content-Type-Options": "nosniff",
    },
  })
})
