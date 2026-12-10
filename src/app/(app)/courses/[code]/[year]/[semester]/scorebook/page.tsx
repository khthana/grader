import { notFound } from "next/navigation"
import { Suspense } from "react"
import { parseCourseSlug, buildCoursePath, courseSlugString } from "@/lib/courses/slug"
import { getDb } from "@/lib/db"
import { getFeatureAccess } from "@/lib/courses/server"
import { isFeatureOn, SCORES_FEATURES } from "@/lib/courses/features"
import { loadGradedQuizSection } from "@/lib/graded-quizzes/scores-loader"
import { loadLabSections } from "@/lib/labs/scores-loader"
import { CategoryScorebook } from "@/components/scorebook/CategoryScorebook"
import { categorySectionShown } from "@/lib/gradebook/category-text"
import { getUserById } from "@/lib/users/repository"
import { fullName } from "@/lib/users/name"
import { ScoreList } from "@/components/scorebook/ScoreList"

interface PageProps {
  params: Promise<{ code: string; year: string; semester: string }>
  searchParams: Promise<{ week?: string }>
}

export default async function CourseScorebookPage({ params, searchParams }: PageProps) {
  const { code, year, semester } = await params
  const { week } = await searchParams

  const slug = parseCourseSlug(code, year, semester)
  if (!slug) notFound()

  // Self-check (don't rely on the layout alone — they render in parallel, #73).
  // Programming, Graded Quizzes or Labs; a section per Feature on (#146, #163).
  const access = await getFeatureAccess(slug, SCORES_FEATURES)
  if (!access) notFound()
  const programming = isFeatureOn(access.course, "programming")
  const gradedQuiz = isFeatureOn(access.course, "graded-quiz")
    ? await loadGradedQuizSection(getDb(), access.course, new Date(), { userId: access.user.id })
    : null
  const labSections = isFeatureOn(access.course, "lab")
    ? await loadLabSections(getDb(), access.course, { userId: access.user.id })
    : null
  const lab = labSections?.lab ?? null
  const project = labSections && categorySectionShown("project", labSections.project) ? labSections.project : null
  const sessionUser = access.user
  const userDetail = await getUserById(getDb(), sessionUser.id)

  const courseSlug = courseSlugString(slug)
  const coursePath = buildCoursePath(slug)
  const initialWeek = week ? parseInt(week, 10) : 1

  const displayName = userDetail
    ? fullName({
        title: userDetail.titleTh,
        name: [userDetail.firstNameTh, userDetail.lastNameTh].filter(Boolean).join(" ") || userDetail.name,
      })
    : sessionUser.name
  const subtitle = userDetail?.idCode ? `${userDetail.idCode} · ${displayName}` : displayName

  return (
    <div className="flex flex-col gap-6 font-thai">
      <div>
        <h1 className="text-2xl font-semibold text-primary">สมุดคะแนนของฉัน</h1>
        <p className="mt-0.5 text-sm text-slate-500">{subtitle}</p>
      </div>
      {programming && (
        <Suspense>
          <ScoreList
            courseSlug={courseSlug}
            coursePath={coursePath}
            initialWeek={initialWeek}
          />
        </Suspense>
      )}
      {gradedQuiz && <CategoryScorebook kind="graded-quiz" section={gradedQuiz} />}
      {lab && <CategoryScorebook kind="lab" section={lab} />}
      {project && <CategoryScorebook kind="project" section={project} />}
    </div>
  )
}
