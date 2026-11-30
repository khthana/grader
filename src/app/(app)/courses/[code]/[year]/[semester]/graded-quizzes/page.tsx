import { notFound } from "next/navigation"
import { parseCourseSlug, buildCoursePath, courseSlugString } from "@/lib/courses/slug"
import { getFeatureAccess } from "@/lib/courses/server"
import { GradedQuizzesTable } from "@/components/graded-quizzes/GradedQuizzesTable"

interface PageProps {
  params: Promise<{ code: string; year: string; semester: string }>
}

// Staff only until Students can sit a Graded Quiz (#136).
export default async function CourseGradedQuizzesPage({ params }: PageProps) {
  const { code, year, semester } = await params
  const slug = parseCourseSlug(code, year, semester)
  if (!slug) notFound()

  const access = await getFeatureAccess(slug, "graded-quiz")
  if (!access?.staff) notFound()

  return (
    <div className="font-thai">
      <div className="mb-6">
        <h1 className="text-2xl font-semibold text-primary">แบบทดสอบย่อย</h1>
        <p className="mt-0.5 text-sm text-slate-500">{code} · {year}/{semester}</p>
      </div>
      <GradedQuizzesTable
        courseSlug={courseSlugString(slug)}
        coursePath={buildCoursePath(slug)}
        canManage={access.manager}
      />
    </div>
  )
}
