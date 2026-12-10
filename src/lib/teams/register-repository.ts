// Registering (or, for staff, changing) a Team's repository (#212) — shared by
// the Student's and the staff route: parse, run the three checks
// (teams/repo-registration.ts), save only when all pass, log.
import { NextResponse } from "next/server"
import { withTransaction, type Queryable } from "@/lib/db"
import { getGitHub, githubOrg, GitHubError } from "@/lib/github/client"
import { safeLog } from "@/lib/logs"
import { checkRepository, parseRepoInput } from "./repo-registration"
import { getTeamRepositoryId, setTeamRepository, type Team } from "./repository"

export async function registerRepository(
  db: Queryable,
  team: Team,
  input: unknown,
  actor: { id: number; email: string },
  /** Staff replace a registered repository; a member's registration never does. */
  { replace }: { replace: boolean }
): Promise<NextResponse> {
  const ref = typeof input === "string" ? parseRepoInput(input) : null
  if (!ref) return NextResponse.json({ error: "รูปแบบไม่ถูกต้อง — ใส่เป็น owner/name เช่น Cyber-OOP-69/team-1" }, { status: 400 })
  const org = githubOrg()
  if (!org) return NextResponse.json({ error: "ระบบยังไม่ได้ตั้งค่า GitHub organization" }, { status: 503 })

  let result
  try {
    result = await checkRepository(getGitHub(), org, ref, team.members)
  } catch (err) {
    if (!(err instanceof GitHubError)) throw err
    console.error("team repository check: GitHub failed", err.message)
    return NextResponse.json({ error: "ติดต่อ GitHub ไม่สำเร็จ — ยังไม่ได้บันทึก ลองใหม่อีกครั้ง หรือแจ้งผู้สอน" }, { status: 502 })
  }
  const repository = result.repository
  if (!repository) return NextResponse.json({ checks: result.checks }, { status: 422 })

  try {
    await withTransaction((tx) => setTeamRepository(tx, team.id, repository, actor.id, { replace }), db)
  } catch (err) {
    if ((err as { code?: string }).code !== "23505") throw err
    // Either key: the repository is another Team's, or a teammate registered one meanwhile.
    const teammateFirst = !replace && (await getTeamRepositoryId(db, team.id)) !== null
    const error = teammateFirst
      ? "ทีมนี้ลงทะเบียน repository แล้ว — ติดต่อผู้สอนเพื่อเปลี่ยน"
      : `${repository.owner}/${repository.name} ลงทะเบียนเป็นของทีมอื่นแล้ว`
    return NextResponse.json({ checks: result.checks, error }, { status: 409 })
  }
  const before = team.repository ? `${team.repository.owner}/${team.repository.name}` : "ไม่มี"
  await safeLog(db, {
    actorId: actor.id,
    actorEmail: actor.email,
    action: "team.repository",
    detail: `ทีม ${team.teamNo}: ${before} → ${repository.owner}/${repository.name}`,
  })
  return NextResponse.json({ checks: result.checks, repository: { owner: repository.owner, name: repository.name } })
}
