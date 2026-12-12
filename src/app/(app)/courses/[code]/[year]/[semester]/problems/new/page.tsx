import { notFound, redirect } from "next/navigation"
import { parseCourseSlug, buildCoursePath, courseSlugString } from "@/lib/courses/slug"
import { getFeatureAccess } from "@/lib/courses/server"
import { listWeeks } from "@/lib/weeks/repository"
import { getDb } from "@/lib/db"
import { ProblemEditor } from "@/components/problems/ProblemEditor"
import { listGroups } from "@/lib/enrollments/repository"
import { rosterTestGroups } from "@/lib/problems/test-set"
import { isImpersonating } from "@/lib/session"
import { resolveAiKeyForUser } from "@/lib/llm/resolve-for-user"
import { aiKeyBadgeOf } from "@/lib/llm/ai-key-badge"

interface PageProps {
  params: Promise<{ code: string; year: string; semester: string }>
  searchParams: Promise<{ weekId?: string }>
}

export default async function NewProblemPage({ params, searchParams }: PageProps) {
  const { code, year, semester } = await params
  const slug = parseCourseSlug(code, year, semester)
  if (!slug) notFound()

  const access = await getFeatureAccess(slug, "programming")
  if (!access) notFound()
  if (!access.manager) redirect(buildCoursePath(slug) + "/problems")
  const { course, user } = access

  const { weekId: weekIdParam } = await searchParams
  const weekIdFromParam = weekIdParam ? Number.parseInt(weekIdParam, 10) : undefined

  const db = getDb()
  const weeks = await listWeeks(db, slug)
  // The tabs of a Split Test Set (#225): the named Groups on the Roster.
  const rosterGroups = rosterTestGroups(await listGroups(db, slug))
  const initialWeekId = weeks.find((w) => w.id === weekIdFromParam)?.id ?? weeks[0]?.id

  // Which key "สร้างด้วย AI" will use — the generate route's own rule (#175).
  const aiKey = aiKeyBadgeOf(await resolveAiKeyForUser(db, user.id, await isImpersonating()))

  return (
    <ProblemEditor
      courseSlug={courseSlugString(slug)}
      coursePath={buildCoursePath(slug)}
      courseLanguage={course.language}
      aiKey={aiKey}
      weeks={weeks}
      rosterGroups={rosterGroups}
      mode="create"
      initialWeekId={initialWeekId}
    />
  )
}
