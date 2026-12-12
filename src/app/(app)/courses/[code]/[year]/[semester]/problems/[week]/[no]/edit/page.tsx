import { notFound, redirect } from "next/navigation"
import { editorAccess } from "@/lib/problems/ta-edit"
import { parseCourseSlug, buildCoursePath, courseSlugString } from "@/lib/courses/slug"
import { getFeatureAccess } from "@/lib/courses/server"
import { getDb } from "@/lib/db"
import { getProblemByWeekAndNo, getReferenceSolutionForStaff } from "@/lib/problems/repository"
import { getWeekByNo, listWeeks } from "@/lib/weeks/repository"
import { ProblemEditor } from "@/components/problems/ProblemEditor"
import { listGroups } from "@/lib/enrollments/repository"
import { rosterTestGroups } from "@/lib/problems/test-set"
import { isImpersonating } from "@/lib/session"
import { resolveAiKeyForUser } from "@/lib/llm/resolve-for-user"
import { aiKeyBadgeOf } from "@/lib/llm/ai-key-badge"

interface PageProps {
  params: Promise<{ code: string; year: string; semester: string; week: string; no: string }>
}

export default async function EditProblemPage({ params }: PageProps) {
  const { code, year, semester, week, no } = await params
  const slug = parseCourseSlug(code, year, semester)
  if (!slug) notFound()

  // Staff of *this* course (#73) — a global role alone is not enough. A manager
  // edits; a TA sees the whole Problem read-only (#221) but edits an I/O
  // Problem's Test Cases (#228).
  const access = await getFeatureAccess(slug, "programming")
  if (!access) notFound()
  if (!access.staff) redirect(buildCoursePath(slug) + "/problems")
  const { course, user } = access

  const weekNo = Number.parseInt(week, 10)
  const problemNo = Number.parseInt(no, 10)
  if (!Number.isFinite(weekNo) || !Number.isFinite(problemNo)) notFound()

  const db = getDb()
  const [weekRecord, weeks] = await Promise.all([getWeekByNo(db, slug, weekNo), listWeeks(db, slug)])
  if (!weekRecord) notFound()

  const problem = await getProblemByWeekAndNo(db, slug, weekRecord.id, problemNo)
  if (!problem) notFound()

  // Gate rides the read: only staff of this course receive the value (the page
  // also redirected everyone else above, so this resolves to ok in practice).
  const refResult = await getReferenceSolutionForStaff(db, { problemId: problem.id, course: slug, user })
  const referenceSolution = refResult.ok ? refResult.solution : ""

  const coursePath = buildCoursePath(slug)
  // The tabs of a Split Test Set (#225): the named Groups on the Roster.
  const rosterGroups = rosterTestGroups(await listGroups(db, slug))
  const courseSlug = courseSlugString(slug)

  // Which key "สร้างด้วย AI" will use — the generate route's own rule (#175).
  const aiKey = !access.manager
    ? null
    : aiKeyBadgeOf(await resolveAiKeyForUser(db, user.id, await isImpersonating()))

  return (
    <ProblemEditor
      courseSlug={courseSlug}
      coursePath={coursePath}
      courseLanguage={course.language}
      aiKey={aiKey}
      weeks={weeks}
      rosterGroups={rosterGroups}
      mode="edit"
      access={editorAccess(access.manager, problem.problemType)}
      problem={problem}
      referenceSolution={referenceSolution}
    />
  )
}
