import { NextResponse } from "next/server"
import { getDb } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { clearTeamRepository, getTeam } from "@/lib/teams/repository"
import { registerRepository } from "@/lib/teams/register-repository"
import { safeLog } from "@/lib/logs"

// Staff change a Team's repository (#212): `{ repository: "owner/name" }` runs
// the same three checks as a member's registration; `{ repository: null }`
// clears it so a member may register again. Logged.
export const PUT = courseRoute<{ code: string; year: string; semester: string; teamId: string }>(
  { mutate: true, feature: "lab" },
  async (request, auth, { teamId }) => {
    const db = getDb()
    const id = Number.parseInt(teamId, 10)
    const team = Number.isFinite(id) ? await getTeam(db, auth.course, id) : null
    if (!team) return NextResponse.json({ error: "ไม่พบทีม" }, { status: 404 })

    const body = (await request.json().catch(() => ({}))) as { repository?: unknown }
    if (body.repository !== null) return registerRepository(db, team, body.repository, auth.user, { replace: true })

    if (!team.repository) return NextResponse.json({ ok: true })
    await clearTeamRepository(db, team.id)
    await safeLog(db, {
      actorId: auth.user.id,
      actorEmail: auth.user.email,
      action: "team.repository",
      detail: `ทีม ${team.teamNo}: ${team.repository.owner}/${team.repository.name} → ไม่มี`,
    })
    return NextResponse.json({ ok: true })
  }
)
