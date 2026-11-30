import type { StudentSittingStatus } from "@/lib/graded-quizzes/sitting"

const BADGE: Record<StudentSittingStatus, { label: string; className: string }> = {
  open: { label: "เปิดให้ทำ", className: "bg-green-100 text-green-700" },
  "in-progress": { label: "กำลังทำ", className: "bg-blue-100 text-secondary" },
  submitted: { label: "ส่งแล้ว", className: "bg-slate-100 text-slate-700" },
  missed: { label: "ไม่ได้ทำ", className: "bg-red-100 text-red-700" },
}

/** A Student's status for one Graded Quiz (#136). */
export function SittingStatusBadge({ status }: { status: StudentSittingStatus }) {
  const badge = BADGE[status]
  return <span className={`rounded-full px-2.5 py-0.5 text-xs ${badge.className}`}>{badge.label}</span>
}
