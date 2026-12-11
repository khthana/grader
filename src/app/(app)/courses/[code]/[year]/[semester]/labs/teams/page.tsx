import { notFound } from "next/navigation"
import { courseSlugString, parseCourseSlug } from "@/lib/courses/slug"
import { getFeatureAccess } from "@/lib/courses/server"
import { formatTerm } from "@/lib/courses/term"
import { getDb } from "@/lib/db"
import { labViewer } from "@/lib/labs/student-access"
import { listTeams } from "@/lib/teams/repository"
import { listMilestoneSends } from "@/lib/labs/milestone-sends"
import { TeamsManager } from "@/components/teams/TeamsManager"

interface PageProps {
  params: Promise<{ code: string; year: string; semester: string }>
}

// The course's Teams (#211): its managers create them by pasting Student ids
// and move or remove members. A Student sees their own Team on the Lab page.
export default async function CourseTeamsPage({ params }: PageProps) {
  const { code, year, semester } = await params
  const slug = parseCourseSlug(code, year, semester)
  if (!slug) notFound()
  const access = await getFeatureAccess(slug, "lab")
  if (!access || labViewer(access) !== "manager") notFound()

  const db = getDb()
  const teams = await listTeams(db, slug)
  const milestones = await listMilestoneSends(db, slug)
  return (
    <div className="font-thai">
      <div className="mb-6">
        <h1 className="text-2xl font-semibold text-primary">ทีม</h1>
        <p className="mt-0.5 text-sm text-slate-500">
          {code} · {formatTerm(slug)} · ทีมละ 1–3 คน สมาชิกต้องอยู่กลุ่มเรียนเดียวกัน
        </p>
      </div>
      <TeamsManager courseSlug={courseSlugString(slug)} initialTeams={teams} milestones={milestones} />
    </div>
  )
}
