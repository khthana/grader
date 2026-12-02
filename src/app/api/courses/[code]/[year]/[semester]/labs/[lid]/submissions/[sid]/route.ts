import { NextResponse } from "next/server"
import { getDb } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { resolveSubmissionFor } from "@/lib/labs/student-route"
import { labSubmissionFor } from "@/lib/labs/student-view"
import { listManualReviews } from "@/lib/labs/manual-repository"

type Params = { code: string; year: string; semester: string; lid: string; sid: string }

/**
 * One Lab Submission and its result — to its owner as the Lab Student View
 * shapes it, to a manager with the raw result and logs too. Anyone else's → 404.
 * The instructor's points and comment come with it once the Lab is released (#163).
 */
export const GET = courseRoute<Params>({ feature: "lab" }, async (_req, auth, params) => {
  const db = getDb()
  const found = await resolveSubmissionFor(db, auth, params, new Date())
  if (found instanceof NextResponse) return found
  const { lab, pack, submission } = found
  const review = (await listManualReviews(db, [submission.id])).get(submission.id)!
  return NextResponse.json({
    submission: labSubmissionFor({ staff: auth.manager }, pack, submission, { releasedAt: lab.releasedAt, review }),
  })
})
