import type { Queryable } from "@/lib/db"
import type { CourseKey } from "@/lib/courses/types"
import { listAllEnrollments } from "@/lib/enrollments/repository"
import { listGameChecks } from "./repository"
import { buildGameReport } from "./report"

/** The course's Use Case Game report (#14) and the checks it was built from. */
export async function loadGameReport(db: Queryable, key: CourseKey, scenario: string | null = null) {
  const roster = await listAllEnrollments(db, { courseKey: key, search: "", group: "" })
  const checks = await listGameChecks(db, key)
  return { report: buildGameReport(roster, checks, scenario), checks }
}
