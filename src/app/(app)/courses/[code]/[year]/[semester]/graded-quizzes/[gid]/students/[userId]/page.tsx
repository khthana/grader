import { CrumbLabels } from "@/components/shell/CrumbNames"
import { notFound } from "next/navigation"
import { parseCourseSlug, buildCoursePath, courseSlugString } from "@/lib/courses/slug"
import { getFeatureAccess } from "@/lib/courses/server"
import { getDb } from "@/lib/db"
import { parseId } from "@/lib/quizzes/route-helpers"
import { findGradedQuizForCourse } from "@/lib/graded-quizzes/route-helpers"
import { GradedQuizStudent } from "@/components/graded-quizzes/GradedQuizStudent"
import { kindRules } from "@/lib/graded-quizzes/kind"
import { formatTerm } from "@/lib/courses/term"
import { findEnrollment } from "@/lib/enrollments/repository"
import { getUserById } from "@/lib/users/repository"
import { fullName } from "@/lib/users/name"
import type { CrumbNames } from "@/lib/breadcrumbs"

interface PageProps {
  params: Promise<{ code: string; year: string; semester: string; gid: string; userId: string }>
}

// Staff: one Student on one Graded Quiz — attempts, answers, events; managers Extend / Void / Make-up (#143).
export default async function GradedQuizStudentPage({ params }: PageProps) {
  const { code, year, semester, gid, userId } = await params
  const slug = parseCourseSlug(code, year, semester)
  if (!slug) notFound()
  const access = await getFeatureAccess(slug, "graded-quiz")
  if (!access?.staff) notFound()
  const quiz = await findGradedQuizForCourse(getDb(), slug, gid)
  const id = parseId(userId)
  if (!quiz || id === null) notFound()
  // The Student's name for the breadcrumb — only for a Student of this Course (#151).
  const [enrolled, student] = await Promise.all([findEnrollment(getDb(), slug, id), getUserById(getDb(), id)])
  const names: CrumbNames = { "[gid]": quiz.title }
  if (enrolled && student) names["[userId]"] = fullName({ title: student.titleTh, name: student.name })

  return (
    <div className="font-thai">
      <CrumbLabels names={names} />
      <div className="mb-6">
        <h1 className="text-2xl font-semibold text-primary">รายบุคคล · {quiz.title}</h1>
        <p className="mt-0.5 text-sm text-slate-500">{code} · {formatTerm(slug)} · {kindRules(quiz.kind).label}</p>
      </div>
      <GradedQuizStudent
        courseSlug={courseSlugString(slug)}
        gradedQuizId={quiz.id}
        userId={id}
        canManage={access.manager}
        makeUps={kindRules(quiz.kind).makeUps}
        backPath={`${buildCoursePath(slug)}/graded-quizzes/${quiz.id}`}
      />
    </div>
  )
}
