import { NextResponse } from "next/server"
import { getDb } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { loadLabReview } from "@/lib/labs/review-loader"
import { resolveLabForManager } from "@/lib/labs/review-route"

type Params = { code: string; year: string; semester: string; lid: string }

/** The class table of a Lab's review (#162): every Student with their Counted Lab Submission. Manager only. */
export const GET = courseRoute<Params>({ feature: "lab" }, async (_req, auth, { lid }) => {
  const db = getDb()
  const lab = await resolveLabForManager(db, auth, lid)
  if (lab instanceof NextResponse) return lab
  return NextResponse.json(await loadLabReview(db, auth.course, lab))
})
