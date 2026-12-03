import { CrumbLabels } from "@/components/shell/CrumbNames"
import { notFound } from "next/navigation"
import { parseCourseSlug, buildCoursePath, courseSlugString } from "@/lib/courses/slug"
import { getFeatureAccess } from "@/lib/courses/server"
import { getDb } from "@/lib/db"
import { findGradedQuizForCourse } from "@/lib/graded-quizzes/route-helpers"
import { GradedQuizReport } from "@/components/graded-quizzes/GradedQuizReport"
import { ExitTicketReport } from "@/components/graded-quizzes/ExitTicketReport"
import { formatTerm } from "@/lib/courses/term"
import { kindRules } from "@/lib/graded-quizzes/kind"

interface PageProps {
  params: Promise<{ code: string; year: string; semester: string; gid: string }>
}

// Staff (TA too): the Graded Quiz report — overview, per question, export (#145);
// an Exit Ticket's is the class check (#198, `kindRules#classReport`).
export default async function GradedQuizReportPage({ params }: PageProps) {
  const { code, year, semester, gid } = await params
  const slug = parseCourseSlug(code, year, semester)
  if (!slug) notFound()
  const access = await getFeatureAccess(slug, "graded-quiz")
  if (!access?.staff) notFound()
  const quiz = await findGradedQuizForCourse(getDb(), slug, gid)
  if (!quiz) notFound()
  const Report = kindRules(quiz.kind).classReport ? ExitTicketReport : GradedQuizReport

  return (
    <div className="font-thai">
      <CrumbLabels names={{ "[gid]": quiz.title }} />
      <div className="mb-6">
        <h1 className="text-2xl font-semibold text-primary">รายงาน · {quiz.title}</h1>
        <p className="mt-0.5 text-sm text-slate-500">{code} · {formatTerm(slug)} · {kindRules(quiz.kind).label}</p>
      </div>
      <Report
        courseSlug={courseSlugString(slug)}
        gradedQuizId={quiz.id}
        backPath={`${buildCoursePath(slug)}/graded-quizzes/${quiz.id}`}
      />
    </div>
  )
}
