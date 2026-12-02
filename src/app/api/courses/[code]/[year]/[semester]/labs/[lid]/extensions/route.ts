import { NextResponse } from "next/server"
import { getDb } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { resolveLabForManager } from "@/lib/labs/review-route"
import { extensionsResponse } from "@/lib/labs/route-helpers"

type Params = { code: string; year: string; semester: string; lid: string }

/** The Lab's Lab Extensions (#164) with the roster — manager only (TA 403, Student 404). */
export const GET = courseRoute<Params>({ feature: "lab" }, async (_req, auth, { lid }) => {
  const db = getDb()
  const lab = await resolveLabForManager(db, auth, lid)
  if (lab instanceof NextResponse) return lab
  return extensionsResponse(db, auth.course, lab.id, new Date())
})
