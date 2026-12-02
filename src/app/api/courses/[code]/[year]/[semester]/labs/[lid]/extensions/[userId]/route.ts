import { NextResponse } from "next/server"
import { getDb, withTransaction } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { listLiveRoster } from "@/lib/graded-quizzes/live"
import { safeLog } from "@/lib/logs"
import { parseId, readJsonObject } from "@/lib/quizzes/route-helpers"
import {
  deleteLabExtension,
  extensionLogDetail,
  extensionOpenRefused,
  getLabExtension,
  mergeLabExtension,
  saveLabExtension,
} from "@/lib/labs/extensions"
import { openRefusedReason } from "@/lib/labs/identity"
import type { LabAuth } from "@/lib/labs/route-helpers"
import { resolveLabForManager } from "@/lib/labs/review-route"
import { extensionsResponse } from "@/lib/labs/route-helpers"

type Params = { code: string; year: string; semester: string; lid: string; userId: string }

const notOnRoster = () => NextResponse.json({ error: "ไม่พบนักศึกษาคนนี้ในรายวิชา" }, { status: 404 })

/** The Lab and the Student on its course's roster, or the response to send. */
async function resolve(auth: LabAuth, params: Params) {
  const db = getDb()
  const lab = await resolveLabForManager(db, auth, params.lid)
  if (lab instanceof NextResponse) return lab
  const userId = parseId(params.userId)
  const student = userId === null ? null : (await listLiveRoster(db, auth.course)).find((s) => s.userId === userId)
  return student ? { db, lab, student } : notOnRoster()
}

/**
 * Set one Student's Lab Extension (#164): `{ opensAt, dueAt?, closesAt, reason }`
 * — ISO, "now" or null, omitted keeps the stored one. It replaces their Group's
 * window. Opening it on a Version whose Fixtures haven't passed (or failed a
 * re-check, #166) → 409.
 */
export const PUT = courseRoute<Params>({ feature: "lab" }, async (req, auth, params) => {
  const found = await resolve(auth, params)
  if (found instanceof NextResponse) return found
  const { db, lab, student } = found
  const now = new Date()
  const stored = await getLabExtension(db, lab.id, student.userId)
  const merged = mergeLabExtension(await readJsonObject(req), { stored, now })
  if (!merged.ok) return NextResponse.json({ error: merged.error }, { status: 400 })
  if (extensionOpenRefused(lab, stored, merged.extension, now)) {
    return NextResponse.json(
      {
        error: `${openRefusedReason(lab.recheckStatus)} — ขยายเวลาให้เปิดรับงานไม่ได้`,
        fixturesStatus: lab.fixturesStatus,
        recheckStatus: lab.recheckStatus,
      },
      { status: 409 }
    )
  }
  await withTransaction((tx) => saveLabExtension(tx, lab.id, student.userId, merged.extension, auth.user.id))
  await safeLog(db, {
    actorId: auth.user.id,
    actorEmail: auth.user.email,
    action: "lab.extension",
    targetId: lab.id,
    detail: extensionLogDetail(student, merged.extension),
  })
  return extensionsResponse(db, auth.course, lab.id, now)
})

/** Remove one Student's Lab Extension — their Group's window applies again. 404 when they have none. */
export const DELETE = courseRoute<Params>({ feature: "lab" }, async (_req, auth, params) => {
  const found = await resolve(auth, params)
  if (found instanceof NextResponse) return found
  const { db, lab, student } = found
  if (!(await deleteLabExtension(db, lab.id, student.userId))) {
    return NextResponse.json({ error: "นักศึกษาคนนี้ไม่มีการขยายเวลา" }, { status: 404 })
  }
  await safeLog(db, {
    actorId: auth.user.id,
    actorEmail: auth.user.email,
    action: "lab.extension",
    targetId: lab.id,
    detail: extensionLogDetail(student, null),
  })
  return extensionsResponse(db, auth.course, lab.id, new Date())
})
