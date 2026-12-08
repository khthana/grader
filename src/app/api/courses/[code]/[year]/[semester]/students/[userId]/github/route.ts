import { NextResponse } from "next/server"
import { getDb } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { getEnrollmentByUser } from "@/lib/enrollments/repository"
import { removeGitHubLink } from "@/lib/github/links"
import { safeLog } from "@/lib/logs"
import { getUserById } from "@/lib/users/repository"

// Remove a Student's GitHub Link (#209, ADR 0018) so they can link the right
// account. A course manager, for a Student of this course; part of Labs (the
// Project Milestones are sent from GitHub).
export const DELETE = courseRoute<{ code: string; year: string; semester: string; userId: string }>(
  { mutate: true, feature: "lab" },
  async (_request, auth, { userId: userIdParam }) => {
    const { user, course } = auth
    const db = getDb()
    const targetId = Number.parseInt(userIdParam, 10)
    const enrollment = Number.isFinite(targetId) ? await getEnrollmentByUser(db, course, targetId) : null
    if (!enrollment) return NextResponse.json({ error: "Not found" }, { status: 404 })

    const removed = await removeGitHubLink(db, targetId)
    if (!removed) return NextResponse.json({ error: "นักศึกษาคนนี้ยังไม่ได้ผูกบัญชี GitHub" }, { status: 404 })

    await safeLog(db, {
      actorId: user.id,
      actorEmail: user.email,
      action: "github.unlink",
      targetId,
      targetEmail: (await getUserById(db, targetId))?.email,
      detail: `@${removed.login} (${removed.githubId})`,
    })
    return NextResponse.json({ ok: true })
  }
)
