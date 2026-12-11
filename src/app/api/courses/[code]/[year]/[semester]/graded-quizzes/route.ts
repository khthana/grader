import { NextResponse } from "next/server"
import { getDb, withTransaction } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { safeLog } from "@/lib/logs"
import { parseGradedQuizImport } from "@/lib/graded-quizzes/import"
import { kindRules, parseKind } from "@/lib/graded-quizzes/kind"
import { readCheckMilestone } from "@/lib/graded-quizzes/milestone"
import {
  createGradedQuiz,
  getGradedQuizForCourse,
  isGradedQuizKeyTaken,
  listGradedQuizzes,
} from "@/lib/graded-quizzes/repository"
import { listGradedQuizzesForStudent } from "@/lib/graded-quizzes/student-access"
import { verifyAndRemember, withToolchainState } from "@/lib/graded-quizzes/toolchain-check"
import { badWeekResponse, gradedImportErrorResponse, parseWeekId } from "@/lib/graded-quizzes/route-helpers"
import { checkQuizWeek, readJsonObject } from "@/lib/quizzes/route-helpers"

/**
 * Staff: every Graded Quiz with its current Version. A Student: those whose
 * Sitting Window has opened for their Group, with their status — no content.
 */
export const GET = courseRoute({ feature: "graded-quiz" }, async (_req, auth) => {
  const db = getDb()
  if (!auth.staff) {
    return NextResponse.json({
      gradedQuizzes: await listGradedQuizzesForStudent(db, auth.course, auth.user.id, new Date()),
    })
  }
  return NextResponse.json({ gradedQuizzes: await withToolchainState(db, await listGradedQuizzes(db, auth.course)) })
})

/**
 * Import a format 2 file as a new Graded Quiz, Version 1: `{ data, weekId? }`.
 * Its programs are verified first (#141); the Version keeps the report and
 * its status — saved even when it fails or the Verifier is down.
 */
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
  // A Milestone Check is tied to one Project Milestone (#219).
  const milestone = await readCheckMilestone(db, auth.course, parseKind(parsed.quiz.kind), body.milestoneLabId)
  if (!milestone.ok) return NextResponse.json({ error: milestone.error }, { status: 400 })
  if (await isGradedQuizKeyTaken(db, auth.course, parsed.quiz.key)) {
    return NextResponse.json(
      { error: `มี Quiz key "${parsed.quiz.key}" ในรายวิชานี้แล้ว — นำเข้าทับที่ Quiz เดิมแทน` },
      { status: 409 }
    )
  }

  const verification = await verifyAndRemember(db, parsed.quiz)
  const id = await withTransaction((tx) =>
    createGradedQuiz(tx, auth.course, {
      weekId,
      milestoneLabId: milestone.milestone?.id ?? null,
      content: parsed.quiz,
      createdBy: auth.user.id,
      verification,
    })
  )
  await safeLog(db, {
    actorId: auth.user.id,
    actorEmail: auth.user.email,
    action: "graded-quiz.create",
    targetId: id,
    detail:
      `${kindRules(parseKind(parsed.quiz.kind)).label} ${parsed.quiz.key}` +
      (milestone.milestone ? ` (Milestone: ${milestone.milestone.title})` : ""),
  })
  const gradedQuiz = await getGradedQuizForCourse(db, auth.course, id)
  return NextResponse.json({ gradedQuiz, notices: parsed.notices }, { status: 201 })
})
