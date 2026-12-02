import type { FixturesStatus } from "@/lib/labs/repository"

const STYLES: Record<FixturesStatus, { label: string; className: string }> = {
  pending: { label: "รอตรวจ fixtures", className: "bg-amber-100 text-amber-700" },
  passed: { label: "fixtures ผ่าน", className: "bg-green-100 text-green-700" },
  failed: { label: "fixtures ไม่ผ่าน", className: "bg-red-100 text-red-700" },
}

export function FixturesStatusBadge({ status }: { status: FixturesStatus }) {
  const { label, className } = STYLES[status]
  return <span className={`rounded-full px-2 py-0.5 text-[11px] ${className}`}>{label}</span>
}
