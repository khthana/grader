import { NextResponse } from "next/server"
import { getDb } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { studentLabPage } from "@/lib/labs/student-access"
import { resolveLabForStudent } from "@/lib/labs/student-route"

type Params = { code: string; year: string; semester: string; lid: string }

/**
 * The Lab as this Student sees it — what to upload, their window, their
 * submissions newest first with queue position and automatic score. Polled by
 * the Lab page while a check is waiting. Student only.
 */
export const GET = courseRoute<Params>({ feature: "lab" }, async (_req, auth, { lid }) => {
  const db = getDb()
  const student = await resolveLabForStudent(db, auth, lid, new Date())
  if (student instanceof NextResponse) return student
  return NextResponse.json(await studentLabPage(db, auth.course, student, auth.user.id))
})
