import { NextResponse } from "next/server"
import { getDb, withTransaction } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { listAllEnrollments } from "@/lib/enrollments/repository"
import { createTeams, listTeams } from "@/lib/teams/repository"
import { parseTeamLines, planTeams } from "@/lib/teams/rules"
import { safeLog } from "@/lib/logs"

// Teams of a Course (#211): its managers list them and create them by pasting
// Student ids, one Team per line. Part of Labs — Project Milestones are sent by
// a Team.
export const GET = courseRoute({ mutate: true, feature: "lab" }, async (_request, auth) => {
  return NextResponse.json({ teams: await listTeams(getDb(), auth.course) })
})

export const POST = courseRoute({ mutate: true, feature: "lab" }, async (request, auth) => {
  const body = (await request.json().catch(() => ({}))) as { text?: unknown }
  if (typeof body.text !== "string") return NextResponse.json({ error: "text is required" }, { status: 400 })

  const db = getDb()
  const { course, user } = auth
  const roster = await listAllEnrollments(db, { courseKey: course, search: "", group: "" })
  const teamed = new Set((await listTeams(db, course)).flatMap((t) => t.members.map((m) => m.userId)))
  const plan = planTeams(
    parseTeamLines(body.text),
    roster.map((r) => ({ userId: r.userId, sid: r.sid, group: r.studyGroup })),
    teamed
  )

  let created: number[]
  try {
    created = await withTransaction((tx) => createTeams(tx, course, plan.teams.map((t) => t.userIds)), db)
  } catch (err) {
    // Another manager created Teams at the same moment (a Team number or a
    // member taken twice): nothing was saved — show the new state and retry.
    if ((err as { code?: string }).code !== "23505") throw err
    return NextResponse.json({ error: "มีการแก้ไขทีมพร้อมกัน กรุณาโหลดหน้าใหม่แล้วลองอีกครั้ง" }, { status: 409 })
  }
  const sidOf = new Map(roster.map((r) => [r.userId, r.sid ?? String(r.userId)]))
  for (const [i, teamNo] of created.entries()) {
    await safeLog(db, {
      actorId: user.id,
      actorEmail: user.email,
      action: "team.create",
      detail: `ทีม ${teamNo}: ${plan.teams[i].userIds.map((id) => sidOf.get(id)).join(", ")}`,
    })
  }
  return NextResponse.json({ created, problems: plan.problems })
})
