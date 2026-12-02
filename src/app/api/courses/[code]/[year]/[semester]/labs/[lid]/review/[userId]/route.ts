import { NextResponse } from "next/server"
import { getDb } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { parseId } from "@/lib/quizzes/route-helpers"
import { loadStudentReview } from "@/lib/labs/review-loader"
import { resolveLabForManager } from "@/lib/labs/review-route"
import { labNotFound } from "@/lib/labs/route-helpers"

type Params = { code: string; year: string; semester: string; lid: string; userId: string }

/**
 * One Student's review page (#162): their submissions, the one on screen
 * (`?sid=`, default their Counted one) with its code, hint lines, result, tail
 * comment, logs and manual points. Manager only; not on the roster / not their
 * submission → 404.
 */
export const GET = courseRoute<Params>({ feature: "lab" }, async (req, auth, { lid, userId }) => {
  const db = getDb()
  const lab = await resolveLabForManager(db, auth, lid)
  if (lab instanceof NextResponse) return lab
  const uid = parseId(userId)
  const sidParam = req.nextUrl.searchParams.get("sid")
  const sid = sidParam === null ? null : parseId(sidParam)
  if (uid === null || (sidParam !== null && sid === null)) return labNotFound()
  const review = await loadStudentReview(db, auth.course, lab, uid, sid)
  return review ? NextResponse.json(review) : labNotFound()
})
