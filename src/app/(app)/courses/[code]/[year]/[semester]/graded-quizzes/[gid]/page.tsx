import { CrumbLabels } from "@/components/shell/CrumbNames"
import { notFound } from "next/navigation"
import { parseCourseSlug, buildCoursePath, courseSlugString } from "@/lib/courses/slug"
import { getFeatureAccess } from "@/lib/courses/server"
import { getDb } from "@/lib/db"
import { listWeeks } from "@/lib/weeks/repository"
import { findGradedQuizForCourse } from "@/lib/graded-quizzes/route-helpers"
import { withToolchainState } from "@/lib/graded-quizzes/toolchain-check"
import { resolveStudentSitting } from "@/lib/graded-quizzes/student-access"
import { GradedQuizDetail } from "@/components/graded-quizzes/GradedQuizDetail"
import { GradedQuizSitting } from "@/components/graded-quizzes/GradedQuizSitting"
import { formatTerm } from "@/lib/courses/term"
import { kindRules } from "@/lib/graded-quizzes/kind"
import { UngradedBadge } from "@/components/graded-quizzes/UngradedBadge"
import { listMilestoneOptions } from "@/lib/graded-quizzes/milestone"
import { CheckMilestonePicker } from "@/components/graded-quizzes/CheckMilestonePicker"

interface PageProps {
  params: Promise<{ code: string; year: string; semester: string; gid: string }>
}

// Staff: the current Version with its answers, the Sitting Windows and a
// preview. A Student: their sitting — not found until their window opens (#136).
export default async function GradedQuizPage({ params }: PageProps) {
  const { code, year, semester, gid } = await params
  const slug = parseCourseSlug(code, year, semester)
  if (!slug) notFound()

  const access = await getFeatureAccess(slug, "graded-quiz")
  if (!access) notFound()
  const db = getDb()
  const coursePath = buildCoursePath(slug)

  if (!access.staff) {
    const sitting = await resolveStudentSitting(db, slug, access.user.id, gid, new Date())
    if (!sitting) notFound()
    return (
      <div className="font-thai">
        <CrumbLabels names={{ "[gid]": sitting.quiz.title }} />
        <div className="mb-6">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-semibold text-primary">{sitting.quiz.title}</h1>
            <UngradedBadge kind={sitting.quiz.kind} />
          </div>
          <p className="mt-0.5 text-sm text-slate-500">{code} · {formatTerm(slug)} · {kindRules(sitting.quiz.kind).label}</p>
        </div>
        <GradedQuizSitting
          courseSlug={courseSlugString(slug)}
          gradedQuizId={sitting.quiz.id}
          listPath={`${coursePath}/graded-quizzes`}
        />
      </div>
    )
  }

  const found = await findGradedQuizForCourse(db, slug, gid)
  if (!found) notFound()
  const [gradedQuiz] = await withToolchainState(db, [found])
  // A Milestone Check names its Project Milestone (#219); a manager may tie it to another.
  const tied = kindRules(gradedQuiz.kind).milestone
  const [weeks, milestones] = await Promise.all([listWeeks(db, slug), tied ? listMilestoneOptions(db, slug) : []])
  const milestone = tied ? (milestones.find((m) => m.id === gradedQuiz.milestoneLabId)?.title ?? "ยังไม่ผูก Milestone") : null

  return (
    <div className="font-thai">
      <CrumbLabels names={{ "[gid]": gradedQuiz.title }} />
      <div className="mb-6">
        <h1 className="text-2xl font-semibold text-primary">{gradedQuiz.title}</h1>
        <p className="mt-0.5 text-sm text-slate-500">
          {code} · {formatTerm(slug)} · {kindRules(gradedQuiz.kind).label}
          {milestone !== null && !access.manager && ` · Milestone: ${milestone}`}
        </p>
        {tied && access.manager && (
          <CheckMilestonePicker
            courseSlug={courseSlugString(slug)}
            gradedQuizId={gradedQuiz.id}
            milestoneLabId={milestones.some((m) => m.id === gradedQuiz.milestoneLabId) ? gradedQuiz.milestoneLabId : null}
            milestones={milestones}
          />
        )}
      </div>
      <GradedQuizDetail
        gradedQuiz={gradedQuiz}
        courseSlug={courseSlugString(slug)}
        coursePath={coursePath}
        weeks={weeks.map((w) => ({ id: w.id, weekNo: w.weekNo, topic: w.topic }))}
        canManage={access.manager}
      />
    </div>
  )
}
