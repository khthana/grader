import { NextResponse } from "next/server"
import { getDb } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { validateRosterRows, type RawRosterRow } from "@/lib/enrollments/import"
import { enrollStudent } from "@/lib/enrollments/enroll"
import { safeLog } from "@/lib/logs"
import type { NameMismatch } from "@/lib/enrollments/name-mismatch"

// grouped: already enrolled; moved to the (different) study group in the row.
type RowStatus = "created" | "enrolled" | "grouped" | "skipped" | "error"

interface RowResult {
  row: number
  status: RowStatus
  idCode: string
  errors?: Record<string, string>
  /** An existing User whose stored name differs — kept, only reported. */
  nameMismatch?: NameMismatch
}

export const POST = courseRoute({ mutate: true }, async (request, auth) => {
  const { user, course } = auth

  const body = (await request.json().catch(() => ({}))) as { rows?: RawRosterRow[] }
  const rows = Array.isArray(body.rows) ? body.rows : []
  const validation = validateRosterRows(rows)

  const db = getDb()
  const results: RowResult[] = []

  for (const r of validation) {
    if (!r.valid || !r.input) {
      results.push({
        row: r.row,
        status: "error",
        idCode: r.input?.idCode ?? "",
        errors: r.errors,
      })
      continue
    }

    const outcome = await enrollStudent(db, course, r.input)
    if (!outcome.ok) {
      results.push({
        row: r.row,
        status: outcome.groupFilled ? "grouped" : "skipped",
        idCode: r.input.idCode,
      })
    } else {
      results.push({
        row: r.row,
        status: outcome.created ? "created" : "enrolled",
        idCode: r.input.idCode,
        ...(outcome.nameMismatch ? { nameMismatch: outcome.nameMismatch } : {}),
      })
    }
  }

  const count = (s: RowStatus) => results.filter((r) => r.status === s).length
  await safeLog(db, {
    actorId: user.id,
    actorEmail: user.email,
    action: "enrollment.import",
    detail: `created ${count("created")}, enrolled ${count("enrolled")}, group set/changed ${count("grouped")}, skipped ${count("skipped")}, failed ${count("error")}`,
  })

  return NextResponse.json({
    results,
    created: count("created"),
    enrolled: count("enrolled"),
    grouped: count("grouped"),
    skipped: count("skipped"),
    failed: count("error"),
    nameMismatches: results.filter((r) => r.nameMismatch).length,
  })
})
