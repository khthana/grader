import { NextResponse } from "next/server"
import { getDb } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { safeLog } from "@/lib/logs"
import { checkQuizWeek, readJsonObject } from "@/lib/quizzes/route-helpers"
import { badWeekResponse, parseWeekId } from "@/lib/graded-quizzes/route-helpers"
import { deleteLab, getLabForCourse, setLabWeek } from "@/lib/labs/repository"
import { findLabForCourse, labNotFound } from "@/lib/labs/route-helpers"

type Params = { code: string; year: string; semester: string; lid: string }

/** One Lab with every Version, its Fixtures status and report — Instructor/Admin. */
export const GET = courseRoute<Params>({ manage: true, feature: "lab" }, async (_req, auth, params) => {
  const lab = await findLabForCourse(getDb(), auth.course, params.lid)
  return lab ? NextResponse.json({ lab }) : labNotFound()
})

/** Sets or clears the Lab's Week label: `{ weekId: number | null }`. */
export const PUT = courseRoute<Params>({ manage: true, feature: "lab" }, async (req, auth, params) => {
  const db = getDb()
  const lab = await findLabForCourse(db, auth.course, params.lid)
  if (!lab) return labNotFound()
  const body = await readJsonObject(req)
  if (!body) return NextResponse.json({ error: "Invalid body" }, { status: 400 })
  const week = parseWeekId(body.weekId)
  if (!week.ok || week.weekId === undefined) return badWeekResponse()
  const weekError = await checkQuizWeek(db, auth.course, week.weekId)
  if (weekError) return weekError

  await setLabWeek(db, auth.course, lab.id, week.weekId)
  const updated = await getLabForCourse(db, auth.course, lab.id)
  await safeLog(db, {
    actorId: auth.user.id,
    actorEmail: auth.user.email,
    action: "lab.update",
    targetId: lab.id,
    detail: `${lab.title}: สัปดาห์ ${updated?.weekNo ?? "-"}`,
  })
  return NextResponse.json({ lab: updated })
})

/** Deletes the Lab with every Version and queued run. */
export const DELETE = courseRoute<Params>({ manage: true, feature: "lab" }, async (_req, auth, params) => {
  const db = getDb()
  const lab = await findLabForCourse(db, auth.course, params.lid)
  if (!lab || !(await deleteLab(db, auth.course, lab.id))) return labNotFound()
  await safeLog(db, {
    actorId: auth.user.id,
    actorEmail: auth.user.email,
    action: "lab.delete",
    targetId: lab.id,
    detail: lab.title,
  })
  return NextResponse.json({ ok: true })
})
