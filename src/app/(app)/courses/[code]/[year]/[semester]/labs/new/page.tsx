import { notFound } from "next/navigation"
import { parseCourseSlug, buildCoursePath, courseSlugString } from "@/lib/courses/slug"
import { getFeatureAccess } from "@/lib/courses/server"
import { formatTerm } from "@/lib/courses/term"
import { getDb } from "@/lib/db"
import { listWeeks } from "@/lib/weeks/repository"
import { LabUploadForm } from "@/components/labs/LabUploadForm"
import { weekOptions } from "@/components/labs/WeekSelect"

interface PageProps {
  params: Promise<{ code: string; year: string; semester: string }>
}

export default async function NewLabPage({ params }: PageProps) {
  const { code, year, semester } = await params
  const slug = parseCourseSlug(code, year, semester)
  if (!slug) notFound()
  const access = await getFeatureAccess(slug, "lab")
  if (!access?.manager) notFound()

  const weeks = await listWeeks(getDb(), slug)

  return (
    <div className="font-thai">
      <div className="mb-6">
        <h1 className="text-2xl font-semibold text-primary">อัปโหลด Lab Pack</h1>
        <p className="mt-0.5 text-sm text-slate-500">{code} · {formatTerm(slug)}</p>
      </div>
      <LabUploadForm
        courseSlug={courseSlugString(slug)}
        coursePath={buildCoursePath(slug)}
        weeks={weekOptions(weeks)}
      />
    </div>
  )
}
