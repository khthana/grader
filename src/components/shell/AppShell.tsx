"use client"

import { useState, type ReactNode } from "react"
import { usePathname } from "next/navigation"
import type { Role, MenuItem } from "@/lib/roles"
import { courseHomePath, courseMenu, type CourseFeatures } from "@/lib/courses/features"
import { Navbar } from "./Navbar"
import { Sidebar } from "./Sidebar"
import { Breadcrumbs } from "./Breadcrumbs"
import { ToastProvider } from "./ToastProvider"
import { ImpersonationBanner } from "./ImpersonationBanner"
import { NavigationGuardProvider } from "./NavigationGuard"
import { CrumbNamesProvider } from "./CrumbNames"

export interface CourseOption {
  code: string
  year: number
  semester: number
  nameTh: string
  features: CourseFeatures
}

interface AppShellProps {
  name: string
  picture: string | null
  roles: Role[]
  activeRole: Role
  courses: CourseOption[]
  activeCourseSlug: string | null
  impersonatedName?: string | null
  children: ReactNode
}

export function AppShell({
  name,
  picture,
  roles,
  activeRole,
  courses,
  activeCourseSlug,
  impersonatedName,
  children,
}: AppShellProps) {
  const [collapsed, setCollapsed] = useState(false)
  const pathname = usePathname()
  // For course-scoped menu items, detect the active course from the URL first,
  // then fall back to the cookie-indicated slug so the sidebar links always
  // point to the right course path.
  const urlCourse = courses.find(
    (c) => pathname.startsWith(`/courses/${c.code}/${c.year}/${c.semester}`)
  )
  const cookieCourse = activeCourseSlug
    ? courses.find((c) => `${c.code}/${c.year}/${c.semester}` === activeCourseSlug)
    : undefined
  const activeCourse = urlCourse ?? cookieCourse ?? courses[0] ?? null

  // The menu leaves out the active course's switched-off Features (#124).
  const rawMenu = courseMenu(activeRole, activeCourse?.features ?? null)

  const courseBasePath = activeCourse
    ? `/courses/${activeCourse.code}/${activeCourse.year}/${activeCourse.semester}`
    : null

  const menu: MenuItem[] = rawMenu.map((item) =>
    item.courseScoped && courseBasePath
      ? { ...item, href: `${courseBasePath}/${item.href.replace(/^\//, "")}` }
      : item
  )

  // The breadcrumb's course-code crumb leads to the top of the Course in the
  // URL for this role — null (text) when none of its course pages is on (#154).
  const courseHome = urlCourse ? courseHomePath(activeRole, urlCourse) : null

  return (
    <ToastProvider>
      <NavigationGuardProvider>
        <CrumbNamesProvider>
        <Navbar
          name={name}
          picture={picture}
          roles={roles}
          activeRole={activeRole}
          courses={courses}
          activeCourseSlug={activeCourseSlug}
        />
        <div className="flex min-h-screen bg-[#F8FAFC] pt-[64px] print:min-h-0 print:bg-white print:pt-0">
          <Sidebar menu={menu} collapsed={collapsed} onToggle={() => setCollapsed((v) => !v)} />
          <div className="flex min-w-0 flex-1 flex-col">
            {impersonatedName && <ImpersonationBanner userName={impersonatedName} />}
            <Breadcrumbs courseHome={courseHome} />
            <main className="mx-auto w-full max-w-[1920px] px-4 py-6 lg:px-8 print:max-w-none print:p-0">
              <div key={pathname} className="content-enter">
                {children}
              </div>
            </main>
          </div>
        </div>
        </CrumbNamesProvider>
      </NavigationGuardProvider>
    </ToastProvider>
  )
}
