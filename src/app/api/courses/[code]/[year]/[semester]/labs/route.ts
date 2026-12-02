import { NextResponse } from "next/server"
import { getDb, withTransaction } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { safeLog } from "@/lib/logs"
import { checkQuizWeek } from "@/lib/quizzes/route-helpers"
import { badWeekResponse } from "@/lib/graded-quizzes/route-helpers"
import { createLab, getLabForCourse, listLabs } from "@/lib/labs/repository"
import { parseWeekField, readPackUpload } from "@/lib/labs/route-helpers"
import { labViewer, listStudentLabs } from "@/lib/labs/student-access"

/**
 * Instructor/Admin: every Lab with its current Version's Fixtures status.
 * Student: the Labs whose window has opened for their Group (#161). TA: 403.
 */
export const GET = courseRoute({ feature: "lab" }, async (_req, auth) => {
  const db = getDb()
  const viewer = labViewer(auth)
  if (viewer === "manager") return NextResponse.json({ labs: await listLabs(db, auth.course) })
  if (viewer === null) return NextResponse.json({ error: "Forbidden" }, { status: 403 })
  return NextResponse.json({ labs: await listStudentLabs(db, auth.course, auth.user.id, new Date()) })
})

/**
 * Upload a Lab Pack zip (multipart `file`, optional `weekId`) as a new Lab,
 * Version 1: saved with its Fixtures status pending and a Fixtures run queued
 * for the lab-worker (ADR 0017).
 */
export const POST = courseRoute({ manage: true, feature: "lab" }, async (req, auth) => {
  const upload = await readPackUpload(req)
  if (!upload.ok) return upload.response
  const week = parseWeekField(upload.weekField)
  if (!week.ok) return badWeekResponse()
  const db = getDb()
  const weekError = await checkQuizWeek(db, auth.course, week.weekId)
  if (weekError) return weekError

  const { labId } = await withTransaction((tx) =>
    createLab(tx, auth.course, { weekId: week.weekId, bundle: upload.parsed, createdBy: auth.user.id })
  )
  await safeLog(db, {
    actorId: auth.user.id,
    actorEmail: auth.user.email,
    action: "lab.create",
    targetId: labId,
    detail: `${upload.parsed.pack.title} (version 1)`,
  })
  const lab = await getLabForCourse(db, auth.course, labId)
  return NextResponse.json({ lab, notices: upload.parsed.notices }, { status: 201 })
})
