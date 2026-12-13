import { notFound } from "next/navigation"
import { parseCourseSlug, courseSlugString } from "@/lib/courses/slug"
import { getFeatureAccess } from "@/lib/courses/server"
import { formatTerm } from "@/lib/courses/term"
import { GameReportPanel } from "@/components/usecase-game/GameReportPanel"

interface PageProps {
  params: Promise<{ code: string; year: string; semester: string }>
}

// The Use Case Game report (#14) — staff only (TA reads); a Student gets a 404.
export default async function UsecaseReportPage({ params }: PageProps) {
  const { code, year, semester } = await params
  const slug = parseCourseSlug(code, year, semester)
  if (!slug) notFound()

  const access = await getFeatureAccess(slug, "usecase-game")
  if (!access?.staff) notFound()

  return (
    <div className="font-thai">
      <div className="mb-6">
        <h1 className="text-2xl font-semibold text-primary">เกม Use Case</h1>
        <p className="mt-0.5 text-sm text-slate-500">{code} · {formatTerm(slug)}</p>
      </div>
      <GameReportPanel courseSlug={courseSlugString(slug)} />
    </div>
  )
}
