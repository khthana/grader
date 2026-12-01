import { MATERIAL_KINDS, materialKindLabel } from "./materials/kinds"

export interface Crumb {
  label: string
  href: string
}

const HOME: Crumb = { label: "หน้าหลัก", href: "/dashboard" }

// Path segment → Thai label. "dashboard" is represented by the home crumb.
const SEGMENT_LABELS: Record<string, string> = {
  users: "จัดการผู้ใช้",
  logs: "บันทึกกิจกรรม",
  students: "รายชื่อนักศึกษา",
  quizzes: "แบบทดสอบ",
  "graded-quizzes": "แบบทดสอบย่อย",
  grading: "ตรวจข้อตอบสั้น",
  report: "รายงาน",
  syllabus: "ประมวลรายวิชา",
  materials: "เอกสารการสอน",
  // A Teaching Material page ends in its Kind (…/materials/3/slides).
  ...Object.fromEntries(MATERIAL_KINDS.map((kind) => [kind, materialKindLabel(kind)])),
  problems: "โจทย์ปัญหา",
  review: "ตรวจงาน",
  gradebook: "สมุดคะแนน",
  assignments: "งานที่ได้มอบหมาย",
}

function labelFor(segment: string): string {
  if (SEGMENT_LABELS[segment]) return SEGMENT_LABELS[segment]
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

export function deriveBreadcrumbs(pathname: string): Crumb[] {
  const segments = pathname.split("/").filter(Boolean)
  const crumbs: Crumb[] = [HOME]

  let href = ""
  for (const segment of segments) {
    href += `/${segment}`
    if (segment === "dashboard") continue // already the home crumb
    crumbs.push({ label: labelFor(segment), href })
  }

  return crumbs
}
