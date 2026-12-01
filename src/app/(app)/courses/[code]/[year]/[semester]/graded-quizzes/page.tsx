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

interface PageProps {
  params: Promise<{ code: string; year: string; semester: string }>
}

// Staff: every Graded Quiz. A Student: those whose Sitting Window has opened
// for their Group, with their status (#136).
export default async function CourseGradedQuizzesPage({ params }: PageProps) {
  const { code, year, semester } = await params
  const slug = parseCourseSlug(code, year, semester)
  if (!slug) notFound()

  const access = await getFeatureAccess(slug, "graded-quiz")
  if (!access) notFound()
  const coursePath = buildCoursePath(slug)

  return (
    <div className="font-thai">
      <div className="mb-6">
        <h1 className="text-2xl font-semibold text-primary">แบบทดสอบย่อย</h1>
        <p className="mt-0.5 text-sm text-slate-500">{code} · {formatTerm(slug)}</p>
      </div>
      {access.staff ? (
        <GradedQuizzesTable courseSlug={courseSlugString(slug)} coursePath={coursePath} canManage={access.manager} />
      ) : (
        <StudentList items={await listGradedQuizzesForStudent(getDb(), slug, access.user.id, new Date())} coursePath={coursePath} />
      )}
    </div>
  )
}

function StudentList({
  items,
  coursePath,
}: {
  items: StudentGradedQuizItem[]
  coursePath: string
}) {
  if (items.length === 0) {
    return (
      <div className="rounded-xl border border-gray-200 bg-white py-16 text-center text-sm text-slate-400">
        ยังไม่มีแบบทดสอบย่อยที่เปิดให้ทำ
      </div>
    )
  }
  return (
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
                {q.closesAt && ` · ปิด ${new Date(q.closesAt).toLocaleString("th-TH", { dateStyle: "medium", timeStyle: "short" })}`}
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
  )
}
