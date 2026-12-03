import { notFound } from "next/navigation"
import { buildCoursePath, courseSlugString, parseCourseSlug } from "@/lib/courses/slug"
import { getCourseAccess } from "@/lib/courses/server"
import { courseHomePath, isFeatureOn } from "@/lib/courses/features"
import { ReverifyBanner } from "@/components/graded-quizzes/ReverifyBanner"
import { ExitTicketHomeCards } from "@/components/graded-quizzes/ExitTicketHomeCards"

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
  // A Student's course home shows each open Exit Ticket with its Access Code box (#197).
  const homePath = !access.staff && isFeatureOn(access.course, "graded-quiz") ? courseHomePath("Student", access.course) : null
  return (
    <>
      {banner && <ReverifyBanner courseSlug={courseSlugString(slug)} coursePath={buildCoursePath(slug)} />}
      {homePath && (
        <ExitTicketHomeCards courseSlug={courseSlugString(slug)} coursePath={buildCoursePath(slug)} homePath={homePath} />
      )}
      {children}
    </>
  )
}
