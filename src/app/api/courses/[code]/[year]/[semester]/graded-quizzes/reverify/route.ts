import { NextResponse } from "next/server"
import { getDb } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { loadReverifyBanner } from "@/lib/graded-quizzes/reverify-loader"

/**
 * Managers: the re-verify banner (#180) — quizzes verified on another compiler /
 * Valgrind than the last seen one, and failed ones that had a Sitting scheduled.
 * Reads the DB only. A TA or Student gets 403 (the banner is for those who can verify).
 */
export const GET = courseRoute({ manage: true, feature: "graded-quiz" }, async (_req, auth) =>
  NextResponse.json({ banner: await loadReverifyBanner(getDb(), auth.course, new Date()) })
)
