import { notFound } from "next/navigation"
import { parseCourseSlug, buildCoursePath, courseSlugString } from "@/lib/courses/slug"
import { getFeatureAccess } from "@/lib/courses/server"
import { getDb } from "@/lib/db"
import { findGradedQuizForCourse } from "@/lib/graded-quizzes/route-helpers"
import { GradedQuizProjector } from "@/components/graded-quizzes/GradedQuizProjector"

interface PageProps {
  params: Promise<{ code: string; year: string; semester: string; gid: string }>
  searchParams: Promise<{ group?: string }>
}

// Staff: the projector page — one Group's Access Code over the whole screen with live counts (#137).
export default async function GradedQuizProjectorPage({ params, searchParams }: PageProps) {
  const { code, year, semester, gid } = await params
  const slug = parseCourseSlug(code, year, semester)
  if (!slug) notFound()
  const access = await getFeatureAccess(slug, "graded-quiz")
  if (!access?.staff) notFound()
  const quiz = await findGradedQuizForCourse(getDb(), slug, gid)
  if (!quiz) notFound()
  const { group } = await searchParams

  return (
    <GradedQuizProjector
      courseSlug={courseSlugString(slug)}
      gradedQuizId={quiz.id}
      title={quiz.title}
      groupKey={group ?? null}
      backPath={`${buildCoursePath(slug)}/graded-quizzes/${quiz.id}`}
    />
  )
}
