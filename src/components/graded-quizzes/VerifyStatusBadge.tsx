import type { VerifyStatus } from "@/lib/graded-quizzes/repository"

const STYLES: Record<VerifyStatus, { label: string; className: string }> = {
  pending: { label: "รอ verify", className: "bg-amber-100 text-amber-700" },
  passed: { label: "verify ผ่าน", className: "bg-green-100 text-green-700" },
  failed: { label: "verify ไม่ผ่าน", className: "bg-red-100 text-red-700" },
  "not-needed": { label: "ไม่ต้อง verify", className: "bg-slate-100 text-slate-500" },
}

export function VerifyStatusBadge({ status }: { status: VerifyStatus }) {
  const { label, className } = STYLES[status]
  return <span className={`rounded-full px-2 py-0.5 text-[11px] ${className}`}>{label}</span>
}
