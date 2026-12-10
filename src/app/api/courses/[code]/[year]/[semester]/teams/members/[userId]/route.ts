import { NextResponse } from "next/server"
import { getDb, withTransaction } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { getEnrollmentByUser } from "@/lib/enrollments/repository"
import { getUserById } from "@/lib/users/repository"
import { addTeamMember, getTeam, getTeamOf, removeTeamMember } from "@/lib/teams/repository"
import { checkJoin } from "@/lib/teams/rules"
import { safeLog } from "@/lib/logs"

// Move a Student of this Course into another Team (`{ teamId }`) or take them
// out of their Team (`{ teamId: null }`) — #211. Work already sent stays with
// the members it had when sent (CONTEXT "Team").
export const PUT = courseRoute<{ code: string; year: string; semester: string; userId: string }>(
  { mutate: true, feature: "lab" },
  async (request, auth, { userId: userIdParam }) => {
    const db = getDb()
    const { course, user } = auth
    const userId = Number.parseInt(userIdParam, 10)
    const enrollment = Number.isFinite(userId) ? await getEnrollmentByUser(db, course, userId) : null
    if (!enrollment) return NextResponse.json({ error: "Not found" }, { status: 404 })

    const body = (await request.json().catch(() => ({}))) as { teamId?: unknown }
    if (body.teamId !== null && typeof body.teamId !== "number") {
      return NextResponse.json({ error: "teamId must be a number or null" }, { status: 400 })
    }

    const from = await getTeamOf(db, course, userId)
    const sid = (await getUserById(db, userId))?.idCode ?? String(userId)
    const log = (action: "team.move" | "team.remove", detail: string) =>
      safeLog(db, { actorId: user.id, actorEmail: user.email, action, targetId: userId, detail })

    if (body.teamId === null) {
      if (!from) return NextResponse.json({ error: "นักศึกษาคนนี้ไม่มีทีม" }, { status: 404 })
      await withTransaction((tx) => removeTeamMember(tx, course, userId), db)
      await log("team.remove", `${sid} ออกจากทีม ${from.teamNo}`)
      return NextResponse.json({ ok: true })
    }

    // The target is read and checked on the transaction's connection, so the
    // rule is judged on the members the write lands beside.
    const teamId = body.teamId
    const outcome = await withTransaction(async (tx) => {
      const to = await getTeam(tx, course, teamId)
      if (!to) return { status: 404, error: "ไม่พบทีม" } as const
      const problem = checkJoin({ userId, group: enrollment.studyGroup }, to.members)
      if (problem) return { status: 400, error: problem } as const
      await removeTeamMember(tx, course, userId)
      await addTeamMember(tx, course, to.id, userId)
      return { status: 200, teamNo: to.teamNo } as const
    }, db)
    if (outcome.status !== 200) return NextResponse.json({ error: outcome.error }, { status: outcome.status })
    await log("team.move", `${sid}: ${from ? `ทีม ${from.teamNo}` : "ไม่มีทีม"} → ทีม ${outcome.teamNo}`)
    return NextResponse.json({ ok: true })
  }
)
