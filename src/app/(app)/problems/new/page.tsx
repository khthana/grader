import { notFound, redirect } from "next/navigation"
import { getCourseAccess, getCourseContext } from "@/lib/courses/server"
import { resolveLegacyRedirect } from "@/lib/courses/legacy-redirect"

interface PageProps {
  searchParams: Promise<{ weekId?: string }>
}

export default async function LegacyNewProblemPage({ searchParams }: PageProps) {
  const { activeCourse } = await getCourseContext()
  if (!activeCourse) redirect("/courses")

  const { weekId } = await searchParams
  const query = weekId ? `?weekId=${weekId}` : ""
  const next = resolveLegacyRedirect(activeCourse, await getCourseAccess(activeCourse), { section: "problems", requires: "linked" })
  if (next.kind !== "redirect") notFound()
  redirect(`${next.path}/new${query}`)
}
