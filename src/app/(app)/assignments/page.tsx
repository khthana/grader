import { notFound, redirect } from "next/navigation"
import { getCourseAccess, getCourseContext } from "@/lib/courses/server"
import { resolveLegacyRedirect } from "@/lib/courses/legacy-redirect"

export default async function AssignmentsPage() {
  const { activeCourse } = await getCourseContext()
  if (!activeCourse) {
    return (
      <div className="flex flex-col gap-6 font-thai">
        <h1 className="text-2xl font-semibold text-primary">งานที่ได้รับมอบหมาย</h1>
        <div className="rounded-xl border border-gray-200 bg-white py-16 text-center text-sm text-slate-400">
          กรุณาเลือกรายวิชาก่อน
        </div>
      </div>
    )
  }
  // 404 when not linked to the active course or its Programming Assignments are off (#126).
  const next = resolveLegacyRedirect(activeCourse, await getCourseAccess(activeCourse), { section: "assignments", requires: "linked" })
  if (next.kind !== "redirect") notFound()
  redirect(next.path)
}
