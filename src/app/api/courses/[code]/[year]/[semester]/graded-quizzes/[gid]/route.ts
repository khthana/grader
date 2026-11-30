import { NextResponse } from "next/server"
import { getDb, withTransaction } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { safeLog } from "@/lib/logs"
import { parseGradedQuizImport } from "@/lib/graded-quizzes/import"
import {
  addGradedQuizVersion,
  deleteGradedQuiz,
  getGradedQuizForCourse,
  setGradedQuizWeek,
} from "@/lib/graded-quizzes/repository"
import {
  badWeekResponse,
  findGradedQuizForCourse,
  gradedImportErrorResponse,
  gradedQuizNotFound as notFound,
  parseWeekId,
} from "@/lib/graded-quizzes/route-helpers"
import { resolveSittingFor, sittingResponse } from "@/lib/graded-quizzes/attempt-route"
import { checkQuizWeek, readJsonObject } from "@/lib/quizzes/route-helpers"
import { verifyContent } from "@/lib/graded-quizzes/verify"

type Params = { code: string; year: string; semester: string; gid: string }

/**
 * Staff: the whole Graded Quiz — the current Version's file, answers included.
 * A Student: their sitting as `GET …/attempt` gives it (404 until their window opens).
 */
export const GET = courseRoute<Params>({ feature: "graded-quiz" }, async (_req, auth, { gid }) => {
  const db = getDb()
  if (!auth.staff) {
    const now = new Date()
    const sitting = await resolveSittingFor(db, auth, gid, now)
    return sitting instanceof NextResponse ? sitting : sittingResponse(db, sitting, now)
  }
  const gradedQuiz = await findGradedQuizForCourse(db, auth.course, gid)
  if (!gradedQuiz) return notFound()
  return NextResponse.json({ gradedQuiz })
})

/**
 * `{ data?, weekId? }` — re-import the file as the next Version (the quiz
 * follows the file's title, description and time limit) and/or set the Week
 * label (omitted keeps it). The file must keep the quiz's `key`. Re-import
 * once a Student has started is restricted by #142.
 */
export const PUT = courseRoute<Params>({ manage: true, feature: "graded-quiz" }, async (req, auth, { gid }) => {
  const db = getDb()
  const existing = await findGradedQuizForCourse(db, auth.course, gid)
  if (!existing) return notFound()

  const body = await readJsonObject(req)
  if (!body) return NextResponse.json({ error: "Invalid body" }, { status: 400 })

  const week = parseWeekId(body.weekId)
  if (!week.ok) return badWeekResponse()
  const weekId = week.weekId === undefined ? existing.weekId : week.weekId
  const weekError = await checkQuizWeek(db, auth.course, weekId)
  if (weekError) return weekError

  let detail = "week"
  if (body.data !== undefined) {
    const parsed = parseGradedQuizImport(body.data, auth.course)
    if (!parsed.ok) return gradedImportErrorResponse(parsed.errors)
    if (parsed.quiz.key !== existing.key) {
      return gradedImportErrorResponse([
        { path: "key", message: `key ต้องเป็น "${existing.key}" เหมือนเดิม (ไฟล์นี้คือ "${parsed.quiz.key}")` },
      ])
    }
    const verification = await verifyContent(parsed.quiz)
    const versionNo = await withTransaction((tx) =>
      addGradedQuizVersion(tx, existing.id, { weekId, content: parsed.quiz, createdBy: auth.user.id, verification })
    )
    detail = `version ${versionNo}`
  } else {
    await setGradedQuizWeek(db, existing.id, weekId)
  }

  await safeLog(db, {
    actorId: auth.user.id,
    actorEmail: auth.user.email,
    action: "graded-quiz.update",
    targetId: existing.id,
    detail,
  })
  return NextResponse.json({ gradedQuiz: await getGradedQuizForCourse(db, auth.course, existing.id) })
})

export const DELETE = courseRoute<Params>({ manage: true, feature: "graded-quiz" }, async (_req, auth, { gid }) => {
  const db = getDb()
  const existing = await findGradedQuizForCourse(db, auth.course, gid)
  if (!existing) return notFound()

  await deleteGradedQuiz(db, existing.id)
  await safeLog(db, {
    actorId: auth.user.id,
    actorEmail: auth.user.email,
    action: "graded-quiz.delete",
    targetId: existing.id,
    detail: existing.title,
  })
  return NextResponse.json({ ok: true })
})
