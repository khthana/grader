import { NextResponse } from "next/server"
import { getDb } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { safeLog } from "@/lib/logs"
import { kindRules } from "@/lib/graded-quizzes/kind"
import { readCheckMilestone } from "@/lib/graded-quizzes/milestone"
import { setGradedQuizMilestone } from "@/lib/graded-quizzes/repository"
import { findGradedQuizForCourse, gradedQuizNotFound as notFound } from "@/lib/graded-quizzes/route-helpers"
import { readJsonObject } from "@/lib/quizzes/route-helpers"

type Params = { code: string; year: string; semester: string; gid: string }

/**
 * `{ milestoneLabId }` — tie a Milestone Check to another Project Milestone of
 * the course (#219): one left untied by a deleted Lab or a Course Duplication,
 * or a wrong choice. Only a check takes one (else 400).
 */
export const PUT = courseRoute<Params>({ manage: true, feature: "graded-quiz" }, async (req, auth, { gid }) => {
  const db = getDb()
  const quiz = await findGradedQuizForCourse(db, auth.course, gid)
  if (!quiz) return notFound()
  if (!kindRules(quiz.kind).milestone) {
    return NextResponse.json({ error: `${kindRules(quiz.kind).label} ไม่ผูกกับ Milestone` }, { status: 400 })
  }
  const body = await readJsonObject(req)
  if (!body) return NextResponse.json({ error: "Invalid body" }, { status: 400 })
  const read = await readCheckMilestone(db, auth.course, quiz.kind, body.milestoneLabId)
  if (!read.ok) return NextResponse.json({ error: read.error }, { status: 400 })
  const milestone = read.milestone!
  if (milestone.id !== quiz.milestoneLabId) {
    await setGradedQuizMilestone(db, quiz.id, milestone.id)
    await safeLog(db, {
      actorId: auth.user.id,
      actorEmail: auth.user.email,
      action: "graded-quiz.milestone",
      targetId: quiz.id,
      detail: `${quiz.key} → Milestone ${milestone.title}`,
    })
  }
  return NextResponse.json({ milestone })
})
