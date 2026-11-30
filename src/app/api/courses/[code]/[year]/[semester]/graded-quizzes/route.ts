import { NextResponse } from "next/server"
import { getDb, withTransaction } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { safeLog } from "@/lib/logs"
import { parseGradedQuizImport } from "@/lib/graded-quizzes/import"
import {
  createGradedQuiz,
  getGradedQuizForCourse,
  isGradedQuizKeyTaken,
  listGradedQuizzes,
} from "@/lib/graded-quizzes/repository"
import { badWeekResponse, gradedImportErrorResponse, parseWeekId } from "@/lib/graded-quizzes/route-helpers"
import { checkQuizWeek, readJsonObject } from "@/lib/quizzes/route-helpers"

/** Staff: every Graded Quiz with its current Version. Students see none yet (#136). */
export const GET = courseRoute({ staff: true, feature: "graded-quiz" }, async (_req, auth) => {
  return NextResponse.json({ gradedQuizzes: await listGradedQuizzes(getDb(), auth.course) })
})

/** Import a format 2 file as a new Graded Quiz, Version 1: `{ data, weekId? }`. */
export const POST = courseRoute({ manage: true, feature: "graded-quiz" }, async (req, auth) => {
  const body = await readJsonObject(req)
  if (!body) return NextResponse.json({ error: "Invalid body" }, { status: 400 })

  const parsed = parseGradedQuizImport(body.data, auth.course)
  if (!parsed.ok) return gradedImportErrorResponse(parsed.errors)

  const week = parseWeekId(body.weekId)
  if (!week.ok) return badWeekResponse()
  const weekId = week.weekId ?? null
  const db = getDb()
  const weekError = await checkQuizWeek(db, auth.course, weekId)
  if (weekError) return weekError
  if (await isGradedQuizKeyTaken(db, auth.course, parsed.quiz.key)) {
    return NextResponse.json(
      { error: `มีแบบทดสอบย่อย key "${parsed.quiz.key}" ในรายวิชานี้แล้ว — นำเข้าทับที่แบบทดสอบเดิมแทน` },
      { status: 409 }
    )
  }

  const id = await withTransaction((tx) =>
    createGradedQuiz(tx, auth.course, { weekId, content: parsed.quiz, createdBy: auth.user.id })
  )
  await safeLog(db, {
    actorId: auth.user.id,
    actorEmail: auth.user.email,
    action: "graded-quiz.create",
    targetId: id,
    detail: parsed.quiz.key,
  })
  const gradedQuiz = await getGradedQuizForCourse(db, auth.course, id)
  return NextResponse.json({ gradedQuiz, notices: parsed.notices }, { status: 201 })
})
