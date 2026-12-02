import { NextResponse } from "next/server"
import { courseRoute } from "@/lib/courses/route"
import { parseGradedQuizImport } from "@/lib/graded-quizzes/import"
import { gradedImportErrorResponse } from "@/lib/graded-quizzes/route-helpers"
import { readJsonObject } from "@/lib/quizzes/route-helpers"
import { getDb } from "@/lib/db"
import { verifyAndRemember } from "@/lib/graded-quizzes/toolchain-check"

/** Parse a format 2 file (`{ data }`) against the course and verify its programs, without saving — the import page's check. */
export const POST = courseRoute({ manage: true, feature: "graded-quiz" }, async (req, auth) => {
  const body = await readJsonObject(req)
  if (!body) return NextResponse.json({ error: "Invalid body" }, { status: 400 })
  const parsed = parseGradedQuizImport(body.data, auth.course)
  if (!parsed.ok) return gradedImportErrorResponse(parsed.errors)
  return NextResponse.json({ quiz: parsed.quiz, notices: parsed.notices, verification: await verifyAndRemember(getDb(), parsed.quiz) })
})
