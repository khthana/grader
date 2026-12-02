export type Role = "Admin" | "Instructor" | "TA" | "Student"

export interface MenuItem {
  label: string
  href: string
  icon: string
  courseScoped?: boolean
}

const MENU = {
  userManagement: { label: "จัดการผู้ใช้", href: "/users", icon: "users" },
  logs: { label: "บันทึกกิจกรรม", href: "/logs", icon: "logs" },
  courses: { label: "รายวิชา", href: "/courses", icon: "courses" },
  syllabus: { label: "ประมวลรายวิชา", href: "/syllabus", icon: "syllabus", courseScoped: true },
  materials: { label: "เอกสารการสอน", href: "/materials", icon: "materials", courseScoped: true },
  students: { label: "รายชื่อนักศึกษา", href: "/students", icon: "students", courseScoped: true },
  quizzes: { label: "แบบทดสอบ", href: "/quizzes", icon: "quizzes", courseScoped: true },
  gradedQuizzes: {
    label: "แบบทดสอบย่อย",
    href: "/graded-quizzes",
    icon: "graded-quizzes",
    courseScoped: true,
  },
  labs: { label: "ปฏิบัติการ", href: "/labs", icon: "labs", courseScoped: true },
  problems: { label: "โจทย์ปัญหา", href: "/problems", icon: "problems", courseScoped: true },
  review: { label: "ตรวจงาน", href: "/review", icon: "review", courseScoped: true },
  gradebook: { label: "สมุดคะแนน", href: "/gradebook", icon: "gradebook", courseScoped: true },
  assignments: { label: "งานที่ได้มอบหมาย", href: "/assignments", icon: "assignments", courseScoped: true },
  scorebook: { label: "สมุดคะแนน", href: "/scorebook", icon: "scorebook", courseScoped: true },
} satisfies Record<string, MenuItem>

const TEACHING_MENU: MenuItem[] = [
  MENU.syllabus,
  MENU.materials,
  MENU.students,
  MENU.quizzes,
  // Graded Quizzes (#135) — staff only until Students can sit one (#136).
  MENU.gradedQuizzes,
  // Labs (#160) — Admin/Instructor only until review (#162) and submitting (#161).
  MENU.labs,
  MENU.problems,
  MENU.review,
  MENU.gradebook,
]
// Review is Admin/Instructor only (#70 — it exposes students' code), so a TA
// menu link would land on a 404 (#78); so are Labs for now (#160).
const TA_MENU = TEACHING_MENU.filter((item) => item !== MENU.review && item !== MENU.labs)

const SIDEBAR_MENU: Record<Role, MenuItem[]> = {
  // Admin is the superset: User Management + activity log + course mgmt + teaching.
  Admin: [MENU.userManagement, MENU.logs, MENU.courses, ...TEACHING_MENU],
  // Instructor manages courses; TA gets the teaching menu without course mgmt
  // or review.
  Instructor: [MENU.courses, ...TEACHING_MENU],
  TA: TA_MENU,
  // Every Role reads the course's Syllabus (#99) and Teaching Materials (#109).
  Student: [MENU.syllabus, MENU.materials, MENU.assignments, MENU.quizzes, MENU.gradedQuizzes, MENU.labs, MENU.scorebook],
}

export function getSidebarMenu(role: Role): MenuItem[] {
  return SIDEBAR_MENU[role]
}

const LANDING_ROUTE: Record<Role, string> = {
  Admin: "/users",
  Instructor: "/students",
  TA: "/students",
  Student: "/assignments",
}

export function getLandingRoute(role: Role): string {
  return LANDING_ROUTE[role]
}

// Highest → lowest privilege. Admin is the superset.
const ROLE_PRIORITY: Role[] = ["Admin", "Instructor", "TA", "Student"]

export const ALL_ROLES: Role[] = ["Admin", "Instructor", "TA", "Student"]

export function isRole(value: string): value is Role {
  return (ALL_ROLES as string[]).includes(value)
}

export function getAssignableRoles(role: Role): Role[] {
  return role === "Admin" ? [...ALL_ROLES] : []
}

export function resolveActiveRole(roles: Role[], requested?: Role): Role | null {
  if (requested && roles.includes(requested)) return requested
  for (const role of ROLE_PRIORITY) {
    if (roles.includes(role)) return role
  }
  return null
}
