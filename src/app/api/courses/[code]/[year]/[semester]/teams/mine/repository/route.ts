import { NextResponse } from "next/server"
import { getDb } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { getTeamOf } from "@/lib/teams/repository"
import { registerRepository } from "@/lib/teams/register-repository"

// A member registers their Team's repository (#212) — once; after that only
// staff change it. Saved only when all three checks pass; the checks come back
// either way, so the Student sees what to fix.
export const POST = courseRoute({ feature: "lab" }, async (request, auth) => {
  const db = getDb()
  const team = await getTeamOf(db, auth.course, auth.user.id)
  if (!team) return NextResponse.json({ error: "คุณยังไม่มีทีม" }, { status: 404 })
  if (team.repository) {
    return NextResponse.json({ error: "ทีมนี้ลงทะเบียน repository แล้ว — ติดต่อผู้สอนเพื่อเปลี่ยน" }, { status: 409 })
  }
  const body = (await request.json().catch(() => ({}))) as { repository?: unknown }
  return registerRepository(db, team, body.repository, auth.user, { replace: false })
})
