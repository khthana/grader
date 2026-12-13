import { NextResponse } from "next/server"
import { getDb } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { getEnrollmentByUser } from "@/lib/enrollments/repository"
import { listStudentGameChecks } from "@/lib/usecase-game/repository"

type Params = { code: string; year: string; semester: string; userId: string }

/** One Student's every Use Case Game check, oldest first (#14; staff, TA reads). 404 off the roster. */
export const GET = courseRoute<Params>({ staff: true, feature: "usecase-game" }, async (_req, auth, { userId }) => {
  const id = Number(userId)
  const db = getDb()
  if (!Number.isInteger(id) || !(await getEnrollmentByUser(db, auth.course, id))) {
    return NextResponse.json({ error: "ไม่พบนักศึกษาคนนี้ในรายวิชา" }, { status: 404 })
  }
  return NextResponse.json({ checks: await listStudentGameChecks(db, auth.course, id) })
})
