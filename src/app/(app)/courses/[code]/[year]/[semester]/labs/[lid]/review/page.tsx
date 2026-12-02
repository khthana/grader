import { notFound } from "next/navigation"
import { parseCourseSlug, buildCoursePath, courseSlugString } from "@/lib/courses/slug"
import { getFeatureAccess } from "@/lib/courses/server"
import { formatTerm } from "@/lib/courses/term"
import { getDb } from "@/lib/db"
import { findLabForCourse } from "@/lib/labs/route-helpers"
import { labViewer } from "@/lib/labs/student-access"
import { loadLabReview } from "@/lib/labs/review-loader"
import { CrumbLabels } from "@/components/shell/CrumbNames"
import { LabReviewTable } from "@/components/labs/LabReviewTable"

interface PageProps {
  params: Promise<{ code: string; year: string; semester: string; lid: string }>
}

// The class table of a Lab's review (#162). Instructor/Admin of the course only.
export default async function LabReviewPage({ params }: PageProps) {
  const { code, year, semester, lid } = await params
  const slug = parseCourseSlug(code, year, semester)
  if (!slug) notFound()
  const access = await getFeatureAccess(slug, "lab")
  if (!access || labViewer(access) !== "manager") notFound()
  const db = getDb()
  const lab = await findLabForCourse(db, slug, lid)
  if (!lab) notFound()
  const review = await loadLabReview(db, slug, lab)

  return (
    <div className="font-thai">
      <CrumbLabels names={{ "[lid]": lab.title }} />
      <div className="mb-6">
        <h1 className="text-2xl font-semibold text-primary">ตรวจงาน · {lab.title}</h1>
        <p className="mt-0.5 text-sm text-slate-500">
          {code} · {formatTerm(slug)} · ส่งแล้ว {review.rows.filter((r) => r.submissionId !== null).length}/
          {review.rows.length} คน
        </p>
      </div>
      <LabReviewTable
        courseSlug={courseSlugString(slug)}
        reviewPath={`${buildCoursePath(slug)}/labs/${lab.id}/review`}
        labId={lab.id}
        initial={review}
      />
    </div>
  )
}
