import { NextResponse } from "next/server"
import { getDb, withTransaction } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { getGitHub, GitHubError } from "@/lib/github/client"
import { isGitHubPack } from "@/lib/labs/pack"
import { studentLabPage } from "@/lib/labs/student-access"
import { resolveLabForSending } from "@/lib/labs/student-route"
import { createLabSubmission } from "@/lib/labs/submissions"
import { getTeamOf } from "@/lib/teams/repository"

type Params = { code: string; year: string; semester: string; lid: string }

/**
 * A Team sends a Project Milestone from GitHub (#215): any member presses
 * ส่งงาน, the pack's tag is resolved to the commit it points at now, and the
 * submission is stored with that commit, the server's time, the sender and the
 * Team's members now — then queued (the lab-worker downloads that commit). The
 * Lab Window is the sender's (late flag; closed → 403). No Team or no
 * repository → 403; no such tag → 422 telling the Team how to push it, and
 * nothing is stored; GitHub out of reach → 502. 201 = the Lab page as the Student sees it.
 */
export const POST = courseRoute<Params>({ feature: "lab" }, async (_req, auth, { lid }) => {
  const db = getDb()
  const now = new Date()
  const sending = await resolveLabForSending(db, auth, lid, now)
  if (sending instanceof NextResponse) return sending
  const { student, current } = sending
  const pack = current.pack
  if (!isGitHubPack(pack)) return NextResponse.json({ error: "Lab นี้ส่งงานด้วยการอัปโหลดไฟล์" }, { status: 400 })

  const team = await getTeamOf(db, auth.course, auth.user.id)
  if (!team) return NextResponse.json({ error: "ยังไม่มีทีม — ติดต่อผู้สอน", reason: "no-team" }, { status: 403 })
  if (!team.repository) {
    return NextResponse.json({ error: "ทีมยังไม่ได้ลงทะเบียน repository", reason: "no-repository" }, { status: 403 })
  }
  const { owner, name } = team.repository
  const tag = pack.github.tagName
  let sha: string | null
  try {
    sha = await getGitHub().resolveTag(owner, name, tag)
  } catch (err) {
    if (err instanceof GitHubError) return NextResponse.json({ error: err.message }, { status: 502 })
    throw err
  }
  if (!sha) {
    return NextResponse.json(
      { error: `ไม่พบ tag ${tag} ใน repo ให้สั่ง git tag ${tag} แล้ว git push origin ${tag}`, reason: "no-tag" },
      { status: 422 }
    )
  }

  await withTransaction((tx) =>
    createLabSubmission(tx, {
      labId: student.lab.id,
      versionId: current.id,
      userId: auth.user.id,
      // The code is the commit's: the reviewer's copy of the required files is kept once checked.
      files: {},
      submittedAt: now,
      isLate: student.state === "late",
      members: team.members.map((m) => m.userId),
      commit: { teamId: team.id, owner, name, tag, sha },
    })
  )
  return NextResponse.json(await studentLabPage(db, auth.course, student, auth.user.id), { status: 201 })
})
