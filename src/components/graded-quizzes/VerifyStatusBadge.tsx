import type { VerifyStatus } from "@/lib/graded-quizzes/repository"
import { DIGEST_WARNING, TOOLCHAIN_CHANGED_ERROR, type ToolchainState } from "@/lib/graded-quizzes/toolchain"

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

/** A passed Version verified on another toolchain than the Verifier's last seen one (#179). */
export function ToolchainBadge({ state }: { state: ToolchainState | undefined }) {
  if (state === "changed") {
    return (
      <span
        className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] text-red-700"
        title={TOOLCHAIN_CHANGED_ERROR}
      >
        ต้อง verify ใหม่
      </span>
    )
  }
  if (state === "digest-only") {
    return (
      <span
        className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] text-amber-700"
        title={DIGEST_WARNING}
      >
        image เปลี่ยน
      </span>
    )
  }
  return null
}
