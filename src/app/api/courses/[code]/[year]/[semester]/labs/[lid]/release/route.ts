import { NextResponse } from "next/server"
import { getDb } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { readJsonObject } from "@/lib/quizzes/route-helpers"
import { safeLog } from "@/lib/logs"
import { loadLabReleaseState } from "@/lib/labs/release"
import { setLabReleased } from "@/lib/labs/repository"
import { resolveLabForManager } from "@/lib/labs/review-route"

type Params = { code: string; year: string; semester: string; lid: string }

/** Manager: whether the Lab's results are released, and what releasing now would warn about (#163). */
export const GET = courseRoute<Params>({ feature: "lab" }, async (_req, auth, { lid }) => {
  const db = getDb()
  const lab = await resolveLabForManager(db, auth, lid)
  if (lab instanceof NextResponse) return lab
  return NextResponse.json(await loadLabReleaseState(db, auth.course, lab, new Date()))
})

/**
 * Manager: `{ released }` — release the results (manual points + comments, the
 * Gradebook column) to every Student at once, or take them back. Never blocked;
 * the response carries the warnings. TA 403, Student 404.
 */
export const PUT = courseRoute<Params>({ feature: "lab" }, async (req, auth, { lid }) => {
  const db = getDb()
  const now = new Date()
  const lab = await resolveLabForManager(db, auth, lid)
  if (lab instanceof NextResponse) return lab
  const body = await readJsonObject(req)
  if (typeof body?.released !== "boolean") {
    return NextResponse.json({ error: "released ต้องเป็น true/false" }, { status: 400 })
  }
  // Releasing again keeps the first release time; an unchanged state writes and logs nothing.
  const releasedAt = body.released ? (lab.releasedAt ?? now.toISOString()) : null
  const state = await loadLabReleaseState(db, auth.course, { ...lab, releasedAt }, now)
  if (releasedAt === lab.releasedAt) return NextResponse.json(state)
  await setLabReleased(db, auth.course, lab.id, releasedAt === null ? null : now)
  const overridden = body.released && state.warnings.length > 0 ? ` (คำเตือน: ${state.warnings.join(", ")})` : ""
  await safeLog(db, {
    actorId: auth.user.id,
    actorEmail: auth.user.email,
    action: "lab.release",
    targetId: lab.id,
    detail: `${lab.title}: ${body.released ? "ประกาศผล" : "ยกเลิกประกาศผล"}${overridden}`,
  })
  return NextResponse.json(state)
})
