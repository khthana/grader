import Link from "next/link"
import { notFound } from "next/navigation"
import { FaPlus } from "react-icons/fa"
import { parseCourseSlug, buildCoursePath } from "@/lib/courses/slug"
import { getFeatureAccess } from "@/lib/courses/server"
import { formatTerm } from "@/lib/courses/term"
import { getDb } from "@/lib/db"
import { listLabs } from "@/lib/labs/repository"
import { FixturesStatusBadge } from "@/components/labs/FixturesStatusBadge"

interface PageProps {
  params: Promise<{ code: string; year: string; semester: string }>
}

// The course's Labs with their current Version's Fixtures status — Instructor/Admin (#160).
export default async function CourseLabsPage({ params }: PageProps) {
  const { code, year, semester } = await params
  const slug = parseCourseSlug(code, year, semester)
  if (!slug) notFound()
  const access = await getFeatureAccess(slug, "lab")
  if (!access?.manager) notFound()

  const coursePath = buildCoursePath(slug)
  const labs = await listLabs(getDb(), slug)

  return (
    <div className="font-thai">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-primary">ปฏิบัติการ</h1>
          <p className="mt-0.5 text-sm text-slate-500">{code} · {formatTerm(slug)}</p>
        </div>
        <Link
          href={`${coursePath}/labs/new`}
          className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm text-white transition hover:bg-primary-hover"
        >
          <FaPlus className="h-3 w-3" />
          อัปโหลด Lab Pack
        </Link>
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
                <FixturesStatusBadge status={lab.fixturesStatus} />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
