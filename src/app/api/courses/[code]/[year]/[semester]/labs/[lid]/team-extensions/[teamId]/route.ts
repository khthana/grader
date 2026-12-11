import { NextResponse } from "next/server"
import { getDb, withTransaction } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { safeLog } from "@/lib/logs"
import { parseId, readJsonObject } from "@/lib/quizzes/route-helpers"
import {
  deleteTeamExtension,
  extensionOpenRefused,
  getTeamExtension,
  mergeLabExtension,
  saveTeamExtension,
  takesTeamExtensions,
  teamExtensionLogDetail,
} from "@/lib/labs/extensions"
import { openRefusedReason } from "@/lib/labs/identity"
import type { LabAuth } from "@/lib/labs/route-helpers"
import { resolveLabForManager } from "@/lib/labs/review-route"
import { teamExtensionsResponse } from "@/lib/labs/route-helpers"
import { getTeam } from "@/lib/teams/repository"

type Params = { code: string; year: string; semester: string; lid: string; teamId: string }

/** The Project Milestone and the course's Team, or the response to send. */
async function resolve(auth: LabAuth, params: Params) {
  const db = getDb()
  const lab = await resolveLabForManager(db, auth, params.lid)
  if (lab instanceof NextResponse) return lab
  if (!takesTeamExtensions(lab)) {
    return NextResponse.json({ error: "ขยายเวลาทั้งทีมได้เฉพาะ Lab หมวด Project" }, { status: 400 })
  }
  const teamId = parseId(params.teamId)
  const team = teamId === null ? null : await getTeam(db, auth.course, teamId)
  return team ? { db, lab, team } : NextResponse.json({ error: "ไม่พบทีมนี้ในรายวิชา" }, { status: 404 })
}

/**
 * Set a Team's Lab Extension on a Project Milestone (#218): `{ opensAt, dueAt?,
 * closesAt, reason }` as for one Student's (#164). Every member is judged by it
 * — it replaces their Group's window and any member's own Extension. Opening it
 * on a Version whose Fixtures haven't passed → 409. Logged `lab.extension`.
 */
export const PUT = courseRoute<Params>({ feature: "lab" }, async (req, auth, params) => {
  const found = await resolve(auth, params)
  if (found instanceof NextResponse) return found
  const { db, lab, team } = found
  const now = new Date()
  const stored = await getTeamExtension(db, lab.id, team.id)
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
  await withTransaction((tx) => saveTeamExtension(tx, lab.id, team.id, merged.extension, auth.user.id))
  await safeLog(db, {
    actorId: auth.user.id,
    actorEmail: auth.user.email,
    action: "lab.extension",
    targetId: lab.id,
    detail: teamExtensionLogDetail(team, merged.extension),
  })
  return teamExtensionsResponse(db, auth.course, lab.id, now)
})

/** Remove a Team's Lab Extension — each member's own window applies again. 404 when it has none. */
export const DELETE = courseRoute<Params>({ feature: "lab" }, async (_req, auth, params) => {
  const found = await resolve(auth, params)
  if (found instanceof NextResponse) return found
  const { db, lab, team } = found
  if (!(await deleteTeamExtension(db, lab.id, team.id))) {
    return NextResponse.json({ error: "ทีมนี้ไม่มีการขยายเวลา" }, { status: 404 })
  }
  await safeLog(db, {
    actorId: auth.user.id,
    actorEmail: auth.user.email,
    action: "lab.extension",
    targetId: lab.id,
    detail: teamExtensionLogDetail(team, null),
  })
  return teamExtensionsResponse(db, auth.course, lab.id, new Date())
})
