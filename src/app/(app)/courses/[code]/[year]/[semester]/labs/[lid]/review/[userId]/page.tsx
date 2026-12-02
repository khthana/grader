import { notFound } from "next/navigation"
import { parseCourseSlug, buildCoursePath, courseSlugString } from "@/lib/courses/slug"
import { getFeatureAccess } from "@/lib/courses/server"
import { formatTerm } from "@/lib/courses/term"
import { getDb } from "@/lib/db"
import { parseId } from "@/lib/quizzes/route-helpers"
import { findLabForCourse } from "@/lib/labs/route-helpers"
import { labViewer } from "@/lib/labs/student-access"
import { loadStudentReview } from "@/lib/labs/review-loader"
import { fullName } from "@/lib/users/name"
import { CrumbLabels } from "@/components/shell/CrumbNames"
import { LabReviewer } from "@/components/labs/LabReviewer"

interface PageProps {
  params: Promise<{ code: string; year: string; semester: string; lid: string; userId: string }>
}

// One Student's Lab review (#162). Instructor/Admin of the course only; a
// user not on the roster → 404.
export default async function LabStudentReviewPage({ params }: PageProps) {
  const { code, year, semester, lid, userId } = await params
  const slug = parseCourseSlug(code, year, semester)
  if (!slug) notFound()
  const access = await getFeatureAccess(slug, "lab")
  if (!access || labViewer(access) !== "manager") notFound()
  const uid = parseId(userId)
  if (uid === null) notFound()
  const db = getDb()
  const lab = await findLabForCourse(db, slug, lid)
  if (!lab) notFound()
  const review = await loadStudentReview(db, slug, lab, uid, null)
  if (!review) notFound()
  const name = fullName(review.student)

  return (
    <div className="font-thai">
      <CrumbLabels names={{ "[lid]": lab.title, "[userId]": name }} />
      <div className="mb-4">
        <h1 className="text-2xl font-semibold text-primary">{name}</h1>
        <p className="mt-0.5 text-sm text-slate-500">
          {review.student.idCode ?? "—"} · {review.student.groupKey ? `กลุ่ม ${review.student.groupKey}` : "ไม่ระบุกลุ่ม"} ·{" "}
          {lab.title} · {code} · {formatTerm(slug)}
        </p>
      </div>
      <LabReviewer
        key={uid}
        courseSlug={courseSlugString(slug)}
        reviewPath={`${buildCoursePath(slug)}/labs/${lab.id}/review`}
        labId={lab.id}
        initial={review}
      />
    </div>
  )
}
