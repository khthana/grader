import { notFound } from "next/navigation"
import { buildCoursePath, courseSlugString, parseCourseSlug } from "@/lib/courses/slug"
import { getCourseAccess } from "@/lib/courses/server"
import { isFeatureOn } from "@/lib/courses/features"
import { ReverifyBanner } from "@/components/graded-quizzes/ReverifyBanner"

export default async function CourseLayout({
  children,
  params,
}: {
  children: React.ReactNode
  params: Promise<{ code: string; year: string; semester: string }>
}) {
  const { code, year, semester } = await params
  const slug = parseCourseSlug(code, year, semester)
  if (!slug) notFound()
  // Entitlement, not just existence (#73): a user with no link to this course
  // (not on its staff, not enrolled, not Admin) gets a 404 for every page in it.
  const access = await getCourseAccess(slug)
  if (!access) notFound()
  // Managers see on every page of the course which Graded Quizzes need verifying again (#180).
  const banner = access.manager && isFeatureOn(access.course, "graded-quiz")
  return (
    <>
      {banner && <ReverifyBanner courseSlug={courseSlugString(slug)} coursePath={buildCoursePath(slug)} />}
      {children}
    </>
  )
}
