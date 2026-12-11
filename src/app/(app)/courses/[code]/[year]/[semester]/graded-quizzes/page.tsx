import Link from "next/link"
import { notFound } from "next/navigation"
import { parseCourseSlug, buildCoursePath, courseSlugString } from "@/lib/courses/slug"
import { getFeatureAccess } from "@/lib/courses/server"
import { getDb } from "@/lib/db"
import { listGradedQuizzesForStudent } from "@/lib/graded-quizzes/student-access"
import type { StudentGradedQuizItem } from "@/lib/graded-quizzes/student-view"
import { GradedQuizzesTable } from "@/components/graded-quizzes/GradedQuizzesTable"
import { SittingStatusBadge } from "@/components/graded-quizzes/SittingStatusBadge"
import { formatTerm } from "@/lib/courses/term"
import { UngradedBadge } from "@/components/graded-quizzes/UngradedBadge"
import { DEFAULT_GRADED_QUIZ_KIND, GRADED_QUIZ_KINDS, kindRules, parseKind, type GradedQuizKind } from "@/lib/graded-quizzes/kind"
import { formatInstant } from "@/lib/time/format"

interface PageProps {
  params: Promise<{ code: string; year: string; semester: string }>
  searchParams: Promise<{ tab?: string }>
}

// Staff: every Graded Quiz. A Student: those whose Sitting Window has opened
// for their Group, with their status (#136). A tab per kind (#194, #219) —
// Quiz, Exit Ticket `?tab=exit`, Milestone Check `?tab=check` — Quiz by default.
export default async function CourseGradedQuizzesPage({ params, searchParams }: PageProps) {
  const { code, year, semester } = await params
  const { tab } = await searchParams
  const kind = parseKind(tab)
  const slug = parseCourseSlug(code, year, semester)
  if (!slug) notFound()

  const access = await getFeatureAccess(slug, "graded-quiz")
  if (!access) notFound()
  const coursePath = buildCoursePath(slug)

  return (
    <div className="font-thai">
      <div className="mb-6">
        <h1 className="text-2xl font-semibold text-primary">Quiz</h1>
        <p className="mt-0.5 text-sm text-slate-500">{code} · {formatTerm(slug)}</p>
      </div>
      <KindTabs current={kind} path={`${coursePath}/graded-quizzes`} />
      {access.staff ? (
        <GradedQuizzesTable
          key={kind}
          courseSlug={courseSlugString(slug)}
          coursePath={coursePath}
          canManage={access.manager}
          kind={kind}
        />
      ) : (
        <StudentList
          items={(await listGradedQuizzesForStudent(getDb(), slug, access.user.id, new Date())).filter(
            (q) => q.kind === kind
          )}
          coursePath={coursePath}
          kind={kind}
        />
      )}
    </div>
  )
}

function KindTabs({ current, path }: { current: GradedQuizKind; path: string }) {
  return (
    <nav className="mb-4 flex gap-1 border-b border-gray-200" aria-label="ชนิด">
      {GRADED_QUIZ_KINDS.map((k) => (
        <Link
          key={k}
          href={k === DEFAULT_GRADED_QUIZ_KIND ? path : `${path}?tab=${k}`}
          aria-current={k === current ? "page" : undefined}
          className={`-mb-px border-b-2 px-4 py-2 text-sm transition ${
            k === current
              ? "border-primary font-medium text-primary"
              : "border-transparent text-slate-500 hover:text-slate-700"
          }`}
        >
          {kindRules(k).label}
        </Link>
      ))}
    </nav>
  )
}

function StudentList({
  items,
  coursePath,
  kind,
}: {
  items: StudentGradedQuizItem[]
  coursePath: string
  kind: GradedQuizKind
}) {
  const badge = <UngradedBadge kind={kind} className="mb-3" />
  if (items.length === 0) {
    return (
      <>
        {badge}
        <div className="rounded-xl border border-gray-200 bg-white py-16 text-center text-sm text-slate-400">
          ยังไม่มี {kindRules(kind).label} ที่เปิดให้ทำ
        </div>
      </>
    )
  }
  return (
    <>
      {badge}
      <ul className="flex flex-col gap-3">
        {items.map((q) => (
          <li key={q.id}>
            <Link
              href={`${coursePath}/graded-quizzes/${q.id}`}
              className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white px-5 py-4 transition hover:border-secondary"
            >
              <div className="flex-1">
                <p className="font-medium text-slate-800">{q.title}</p>
                <p className="mt-0.5 text-xs text-slate-500">
                  {q.weekNo ? `สัปดาห์ที่ ${q.weekNo} · ` : ""}
                  {q.timeLimitMin} นาที
                  {q.closesAt && ` · ปิด ${formatInstant(q.closesAt)}`}
                </p>
              </div>
              {q.released && q.status === "submitted" && (
                <span className="rounded-full bg-blue-100 px-2.5 py-0.5 text-xs font-medium text-blue-800">ประกาศผลแล้ว</span>
              )}
              <SittingStatusBadge status={q.status} />
            </Link>
          </li>
        ))}
      </ul>
    </>
  )
}
