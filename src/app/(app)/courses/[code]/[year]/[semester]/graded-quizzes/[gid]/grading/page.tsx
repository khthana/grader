import { CrumbLabels } from "@/components/shell/CrumbNames"
import { notFound } from "next/navigation"
import { parseCourseSlug, buildCoursePath, courseSlugString } from "@/lib/courses/slug"
import { getFeatureAccess } from "@/lib/courses/server"
import { getDb } from "@/lib/db"
import { findGradedQuizForCourse } from "@/lib/graded-quizzes/route-helpers"
import { GradedQuizGrading } from "@/components/graded-quizzes/GradedQuizGrading"
import { formatTerm } from "@/lib/courses/term"
import { kindRules } from "@/lib/graded-quizzes/kind"

interface PageProps {
  params: Promise<{ code: string; year: string; semester: string; gid: string }>
  searchParams: Promise<{ qid?: string }>
}

// Staff (TA too): review short answers one question at a time, without names by default (#142).
export default async function GradedQuizGradingPage({ params, searchParams }: PageProps) {
  const { code, year, semester, gid } = await params
  const slug = parseCourseSlug(code, year, semester)
  if (!slug) notFound()
  const access = await getFeatureAccess(slug, "graded-quiz")
  if (!access?.staff) notFound()
  const quiz = await findGradedQuizForCourse(getDb(), slug, gid)
  if (!quiz) notFound()
  const { qid } = await searchParams

  return (
    <div className="font-thai">
      <CrumbLabels names={{ "[gid]": quiz.title }} />
      <div className="mb-6">
        <h1 className="text-2xl font-semibold text-primary">ตรวจข้อตอบสั้น · {quiz.title}</h1>
        <p className="mt-0.5 text-sm text-slate-500">{code} · {formatTerm(slug)} · {kindRules(quiz.kind).label}</p>
      </div>
      <GradedQuizGrading
        courseSlug={courseSlugString(slug)}
        gradedQuizId={quiz.id}
        initialQuestionId={qid ?? null}
        backPath={`${buildCoursePath(slug)}/graded-quizzes/${quiz.id}`}
      />
    </div>
  )
}
