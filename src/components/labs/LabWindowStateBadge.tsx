import type { LabWindowState } from "@/lib/labs/windows"

const STATE_BADGE: Record<LabWindowState, { label: string; className: string }> = {
  "not-open": { label: "ยังไม่เปิด", className: "bg-slate-100 text-slate-600" },
  open: { label: "เปิดรับงาน", className: "bg-green-100 text-green-700" },
  late: { label: "เลยกำหนดส่ง (ส่งช้า)", className: "bg-amber-100 text-amber-700" },
  closed: { label: "ปิดรับงานแล้ว", className: "bg-red-100 text-red-700" },
}

export function LabWindowStateBadge({ state }: { state: LabWindowState }) {
  const badge = STATE_BADGE[state]
  return <span className={`w-fit rounded-full px-2 py-0.5 text-xs ${badge.className}`}>{badge.label}</span>
}
