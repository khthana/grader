import { notFound } from "next/navigation"
import { Suspense } from "react"
import { parseCourseSlug, courseSlugString } from "@/lib/courses/slug"
import { getFeatureAccess } from "@/lib/courses/server"
import { SCORES_FEATURES } from "@/lib/courses/features"
import { GradebookTable } from "@/components/gradebook/GradebookTable"
import { formatTerm } from "@/lib/courses/term"

interface PageProps {
  params: Promise<{ code: string; year: string; semester: string }>
}

export default async function CourseGradebookPage({ params }: PageProps) {
  const { code, year, semester } = await params
  const slug = parseCourseSlug(code, year, semester)
  if (!slug) notFound()

  // Programming or Graded Quizzes — the table shows a section per Feature on (#146).
  if (!(await getFeatureAccess(slug, SCORES_FEATURES))?.staff) notFound()

  const courseSlug = courseSlugString(slug)

  return (
    <div className="flex flex-col gap-6 font-thai">
      <div>
        <h1 className="text-2xl font-semibold text-primary">สมุดคะแนน</h1>
        <p className="mt-0.5 text-sm text-slate-500">{code} · {formatTerm(slug)}</p>
      </div>
      {/* GradebookTable reads ?week= (useSearchParams). */}
      <Suspense>
        <GradebookTable courseSlug={courseSlug} />
      </Suspense>
    </div>
  )
}
