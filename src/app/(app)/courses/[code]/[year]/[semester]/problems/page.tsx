import { notFound } from "next/navigation"
import { parseCourseSlug, buildCoursePath, courseSlugString } from "@/lib/courses/slug"
import { getFeatureAccess } from "@/lib/courses/server"
import { ProblemsTable } from "@/components/problems/ProblemsTable"
import { formatTerm } from "@/lib/courses/term"
import { parseWeekParam } from "@/lib/problems/list-path"

interface PageProps {
  params: Promise<{ code: string; year: string; semester: string }>
  searchParams: Promise<{ week?: string }>
}

export default async function CourseProblemsPage({ params, searchParams }: PageProps) {
  const { code, year, semester } = await params
  const { week } = await searchParams
  const slug = parseCourseSlug(code, year, semester)
  if (!slug) notFound()

  const access = await getFeatureAccess(slug, "programming")
  if (!access) notFound()

  const coursePath = buildCoursePath(slug)
  const courseSlug = courseSlugString(slug)
  const canManage = access.manager

  return (
    <div className="font-thai">
      <div className="mb-6">
        <h1 className="text-2xl font-semibold text-primary">โจทย์ปัญหา</h1>
        <p className="mt-0.5 text-sm text-slate-500">{code} · {formatTerm(slug)}</p>
      </div>
      <ProblemsTable
        courseSlug={courseSlug}
        coursePath={coursePath}
        canManage={canManage}
        showStats={access.staff}
        initialWeekNo={parseWeekParam(week)}
      />
    </div>
  )
}
