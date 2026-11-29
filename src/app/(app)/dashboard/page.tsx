import { redirect } from "next/navigation"
import { SESSION_ENDED_PATH } from "@/lib/auth"
import { getCurrentUser, getActiveRoleCookie } from "@/lib/session"
import { resolveActiveRole, type Role } from "@/lib/roles"
import { getCourseContext } from "@/lib/courses/server"
import { landingFor } from "@/lib/courses/features"

// Post-login landing resolver: send each user to their role's home page — a
// Student to the first switched-on page of their active course (#127).
export default async function DashboardPage() {
  const user = await getCurrentUser()
  if (!user) redirect(SESSION_ENDED_PATH)

  const requested = (await getActiveRoleCookie()) as Role | undefined
  const activeRole = resolveActiveRole(user.roles as Role[], requested)
  // No role assigned — the shell layout shows the "no access" state.
  if (!activeRole) return null

  const { activeCourse } = await getCourseContext()
  const landing = landingFor(activeRole, activeCourse?.features ?? null)
  if (landing) redirect(landing)

  // A Student whose active course has every Course Feature switched off.
  return (
    <div className="flex flex-col gap-6 font-thai">
      <h1 className="text-2xl font-semibold text-primary">{activeCourse?.nameTh}</h1>
      <div className="rounded-xl border border-gray-200 bg-white py-16 text-center text-sm text-slate-400">
        รายวิชานี้ยังไม่เปิดใช้งานส่วนใด
      </div>
    </div>
  )
}
