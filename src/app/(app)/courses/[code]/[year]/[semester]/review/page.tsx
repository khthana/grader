import { notFound, redirect } from "next/navigation"
import { Suspense } from "react"
import { parseCourseSlug, courseSlugString, buildCoursePath } from "@/lib/courses/slug"
import { getFeatureAccess } from "@/lib/courses/server"
import { getDb } from "@/lib/db"
import { listProblems } from "@/lib/problems/repository"
import { getProblemIdsWithSubmissions } from "@/lib/submissions/repository"
import { ReviewWorkbench } from "@/components/review/ReviewWorkbench"
import { quizGroups } from "@/lib/quizzes/windows"

interface PageProps {
  params: Promise<{ code: string; year: string; semester: string }>
  searchParams: Promise<{ pid?: string; sid?: string; group?: string }>
}

export default async function CourseReviewPage({ params, searchParams }: PageProps) {
  const { code, year, semester } = await params
  const { pid, group } = await searchParams

  const slug = parseCourseSlug(code, year, semester)
  if (!slug) notFound()

  if (!(await getFeatureAccess(slug, "programming"))?.staff) notFound()

  const db = getDb()
  const [problems, problemIdsWithSubs, groups] = await Promise.all([
    listProblems(db, slug),
    getProblemIdsWithSubmissions(db, slug),
    // The queue's Group filter — the same Group list every window grid shows (#224).
    quizGroups(db, slug, []),
  ])

  if (!pid) {
    const first = problems.find((p) => problemIdsWithSubs.includes(p.id)) ?? problems[0]
    // A bookmarked `?group=` survives the jump to the first Problem (#224).
    const groupQuery = group ? `&group=${encodeURIComponent(group)}` : ""
    if (first) redirect(`${buildCoursePath(slug)}/review?pid=${first.id}${groupQuery}`)
  }

  const courseSlug = courseSlugString(slug)

  return (
    <Suspense>
      <ReviewWorkbench problems={problems} groups={groups} courseSlug={courseSlug} />
    </Suspense>
  )
}
