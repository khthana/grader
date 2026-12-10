import Link from "next/link"
import { notFound } from "next/navigation"
import { FaPlus, FaUsers } from "react-icons/fa"
import { parseCourseSlug, buildCoursePath, courseSlugString } from "@/lib/courses/slug"
import type { CourseKey } from "@/lib/courses/types"
import { getFeatureAccess } from "@/lib/courses/server"
import { formatTerm } from "@/lib/courses/term"
import { getDb } from "@/lib/db"
import { listLabs } from "@/lib/labs/repository"
import { labViewer, listStudentLabs } from "@/lib/labs/student-access"
import { FixturesStatusBadge } from "@/components/labs/FixturesStatusBadge"
import { LabWindowStateBadge } from "@/components/labs/LabWindowStateBadge"
import { formatInstant } from "@/lib/time/format"
import { courseHasTeams, getTeamOf } from "@/lib/teams/repository"
import { studentTeamView } from "@/lib/teams/student-view"
import { StudentTeamCard } from "@/components/teams/StudentTeamCard"

interface PageProps {
  params: Promise<{ code: string; year: string; semester: string }>
}

// The course's Labs: Instructor/Admin see each with its current Version's
// Fixtures status (#160); a Student sees the Labs their Group's window has opened (#161).
export default async function CourseLabsPage({ params }: PageProps) {
  const { code, year, semester } = await params
  const slug = parseCourseSlug(code, year, semester)
  if (!slug) notFound()
  const access = await getFeatureAccess(slug, "lab")
  const viewer = access && labViewer(access)
  if (!access || !viewer) notFound()
  if (viewer === "student") return <StudentLabs slug={slug} userId={access.user.id} />

  const coursePath = buildCoursePath(slug)
  const labs = await listLabs(getDb(), slug)

  return (
    <div className="font-thai">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-primary">Lab</h1>
          <p className="mt-0.5 text-sm text-slate-500">{code} · {formatTerm(slug)}</p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href={`${coursePath}/labs/teams`}
            className="inline-flex items-center gap-2 rounded-lg border border-gray-300 px-4 py-2 text-sm text-gray-700 transition hover:bg-gray-100"
          >
            <FaUsers className="h-3.5 w-3.5" />
            ทีม
          </Link>
          <Link
            href={`${coursePath}/labs/new`}
            className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm text-white transition hover:bg-primary-hover"
          >
            <FaPlus className="h-3 w-3" />
            อัปโหลด Lab Pack
          </Link>
        </div>
      </div>
      {labs.length === 0 ? (
        <div className="rounded-xl border border-gray-200 bg-white py-16 text-center text-sm text-slate-400">
          ยังไม่มี Lab — อัปโหลด Lab Pack เพื่อสร้าง
        </div>
      ) : (
        <ul className="flex flex-col gap-3">
          {labs.map((lab) => (
            <li key={lab.id}>
              <Link
                href={`${coursePath}/labs/${lab.id}`}
                className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white px-5 py-4 transition hover:border-secondary"
              >
                <div className="flex-1">
                  <p className="font-medium text-slate-800">{lab.title}</p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {lab.weekNo ? `สัปดาห์ที่ ${lab.weekNo} · ` : ""}Version {lab.versionNo}
                  </p>
                </div>
                {lab.category === "project" && (
                  <span className="rounded-full bg-violet-50 px-2 py-0.5 text-xs text-violet-700">Project</span>
                )}
                <FixturesStatusBadge status={lab.fixturesStatus} />
                {lab.recheckStatus === "failed" && (
                  <span className="ml-1 rounded-full bg-red-50 px-2 py-0.5 text-xs text-red-700">
                    รุ่นเครื่องตรวจใหม่: fixtures ไม่ผ่าน
                  </span>
                )}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

async function StudentLabs({ slug, userId }: { slug: CourseKey; userId: number }) {
  const coursePath = buildCoursePath(slug)
  const db = getDb()
  const labs = await listStudentLabs(db, slug, userId, new Date())
  const team = await getTeamOf(db, slug, userId)
  const anyTeams = team !== null || (await courseHasTeams(db, slug))
  return (
    <div className="font-thai">
      <div className="mb-6">
        <h1 className="text-2xl font-semibold text-primary">Lab</h1>
        <p className="mt-0.5 text-sm text-slate-500">{slug.code} · {formatTerm(slug)}</p>
      </div>
      <StudentTeamCard team={team && studentTeamView(team, userId)} courseHasTeams={anyTeams} courseSlug={courseSlugString(slug)} />
      {labs.length === 0 ? (
        <div className="rounded-xl border border-gray-200 bg-white py-16 text-center text-sm text-slate-400">
          ยังไม่มี Lab ที่เปิดรับงาน
        </div>
      ) : (
        <ul className="flex flex-col gap-3">
          {labs.map((lab) => (
            <li key={lab.id}>
              <Link
                href={`${coursePath}/labs/${lab.id}`}
                className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white px-5 py-4 transition hover:border-secondary"
              >
                <div className="flex-1">
                  <p className="font-medium text-slate-800">{lab.title}</p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {lab.weekNo ? `สัปดาห์ที่ ${lab.weekNo} · ` : ""}
                    {lab.dueAt ? `กำหนดส่ง ${formatInstant(lab.dueAt)}` : "ไม่มีกำหนดส่ง"}
                  </p>
                </div>
                <span className="text-sm text-slate-600">
                  {lab.submitted ? (lab.autoTotal !== null ? `คะแนนอัตโนมัติ ${lab.autoTotal}` : "ส่งแล้ว") : "ยังไม่ส่ง"}
                </span>
                <LabWindowStateBadge state={lab.state} />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
