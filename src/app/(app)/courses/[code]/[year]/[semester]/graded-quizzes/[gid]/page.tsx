import { notFound } from "next/navigation"
import { parseCourseSlug, buildCoursePath, courseSlugString } from "@/lib/courses/slug"
import { getFeatureAccess } from "@/lib/courses/server"
import { getDb } from "@/lib/db"
import { listWeeks } from "@/lib/weeks/repository"
import { findGradedQuizForCourse } from "@/lib/graded-quizzes/route-helpers"
import { GradedQuizDetail } from "@/components/graded-quizzes/GradedQuizDetail"

interface PageProps {
  params: Promise<{ code: string; year: string; semester: string; gid: string }>
}

// Staff: the current Version with its answers, as a preview. Students see no
// Graded Quiz yet (#136).
export default async function GradedQuizPage({ params }: PageProps) {
  const { code, year, semester, gid } = await params
  const slug = parseCourseSlug(code, year, semester)
  if (!slug) notFound()

  const access = await getFeatureAccess(slug, "graded-quiz")
  if (!access?.staff) notFound()

  const db = getDb()
  const gradedQuiz = await findGradedQuizForCourse(db, slug, gid)
  if (!gradedQuiz) notFound()
  const weeks = await listWeeks(db, slug)

  return (
    <div className="font-thai">
      <div className="mb-6">
        <h1 className="text-2xl font-semibold text-primary">{gradedQuiz.title}</h1>
        <p className="mt-0.5 text-sm text-slate-500">{code} · {year}/{semester} · แบบทดสอบย่อย</p>
      </div>
      <GradedQuizDetail
        gradedQuiz={gradedQuiz}
        courseSlug={courseSlugString(slug)}
        coursePath={buildCoursePath(slug)}
        weeks={weeks.map((w) => ({ id: w.id, weekNo: w.weekNo, topic: w.topic }))}
        canManage={access.manager}
      />
    </div>
  )
}
