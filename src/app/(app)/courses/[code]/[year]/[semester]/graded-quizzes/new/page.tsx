import { notFound } from "next/navigation"
import { parseCourseSlug, buildCoursePath, courseSlugString } from "@/lib/courses/slug"
import { getFeatureAccess } from "@/lib/courses/server"
import { getDb } from "@/lib/db"
import { listWeeks } from "@/lib/weeks/repository"
import { listMilestoneOptions } from "@/lib/graded-quizzes/milestone"
import { GradedQuizImportForm } from "@/components/graded-quizzes/GradedQuizImportForm"
import { formatTerm } from "@/lib/courses/term"

interface PageProps {
  params: Promise<{ code: string; year: string; semester: string }>
}

export default async function NewGradedQuizPage({ params }: PageProps) {
  const { code, year, semester } = await params
  const slug = parseCourseSlug(code, year, semester)
  if (!slug) notFound()

  const access = await getFeatureAccess(slug, "graded-quiz")
  if (!access?.manager) notFound()

  const db = getDb()
  const [weeks, milestones] = await Promise.all([listWeeks(db, slug), listMilestoneOptions(db, slug)])

  return (
    <div className="font-thai">
      <div className="mb-6">
        <h1 className="text-2xl font-semibold text-primary">นำเข้า Quiz / Exit Ticket / Milestone Check</h1>
        <p className="mt-0.5 text-sm text-slate-500">{code} · {formatTerm(slug)}</p>
      </div>
      <GradedQuizImportForm
        courseSlug={courseSlugString(slug)}
        coursePath={buildCoursePath(slug)}
        weeks={weeks.map((w) => ({ id: w.id, weekNo: w.weekNo, topic: w.topic }))}
        mode="create"
        milestones={milestones}
      />
    </div>
  )
}
