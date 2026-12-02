import { NextResponse } from "next/server"
import { getDb } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { resolveSubmissionFor } from "@/lib/labs/student-route"
import { labSubmissionFor } from "@/lib/labs/student-view"

type Params = { code: string; year: string; semester: string; lid: string; sid: string }

/**
 * One Lab Submission and its result — to its owner as the Lab Student View
 * shapes it, to a manager with the raw result and logs too. Anyone else's → 404.
 */
export const GET = courseRoute<Params>({ feature: "lab" }, async (_req, auth, params) => {
  const found = await resolveSubmissionFor(getDb(), auth, params, new Date())
  if (found instanceof NextResponse) return found
  return NextResponse.json({ submission: labSubmissionFor({ staff: auth.manager }, found.pack, found.submission) })
})
