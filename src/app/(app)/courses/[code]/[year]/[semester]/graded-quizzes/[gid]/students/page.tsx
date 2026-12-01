import { notFound, redirect } from "next/navigation"
import { parseCourseSlug, buildCoursePath } from "@/lib/courses/slug"

interface PageProps {
  params: Promise<{ code: string; year: string; semester: string; gid: string }>
}

// The breadcrumb above a Student's page (#143) — the Student list is the quiz page's results table.
export default async function GradedQuizStudentsPage({ params }: PageProps) {
  const { code, year, semester, gid } = await params
  const slug = parseCourseSlug(code, year, semester)
  if (!slug) notFound()
  redirect(`${buildCoursePath(slug)}/graded-quizzes/${encodeURIComponent(gid)}`)
}
