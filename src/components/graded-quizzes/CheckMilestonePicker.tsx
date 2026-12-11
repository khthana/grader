"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { useToast } from "@/components/shell/ToastProvider"
import type { MilestoneOption } from "@/lib/graded-quizzes/milestone"

/** Staff: the Project Milestone a Milestone Check is tied to, changed in place (#219). */
export function CheckMilestonePicker({
  courseSlug,
  gradedQuizId,
  milestoneLabId,
  milestones,
}: {
  courseSlug: string
  gradedQuizId: number
  milestoneLabId: number | null
  milestones: MilestoneOption[]
}) {
  const router = useRouter()
  const { notify } = useToast()
  const [busy, setBusy] = useState(false)

  async function choose(value: string) {
    if (!value) return
    setBusy(true)
    const res = await fetch(`/api/courses/${courseSlug}/graded-quizzes/${gradedQuizId}/milestone`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ milestoneLabId: Number(value) }),
    })
    setBusy(false)
    if (!res.ok) {
      const body = await res.json().catch(() => ({}))
      return notify("error", body.error ?? "บันทึก Milestone ไม่สำเร็จ")
    }
    notify("success", "บันทึก Milestone แล้ว")
    router.refresh()
  }

  return (
    <label className="mt-2 flex items-center gap-2 text-sm text-slate-600">
      Milestone
      <select
        value={milestoneLabId ?? ""}
        disabled={busy || milestones.length === 0}
        onChange={(e) => choose(e.target.value)}
        className={`rounded-lg border px-2 py-1 ${milestoneLabId === null ? "border-amber-400 bg-amber-50" : "border-gray-300"}`}
      >
        <option value="">{milestones.length === 0 ? "ยังไม่มี Milestone ของโปรเจกต์" : "ยังไม่ผูก — เลือก Milestone…"}</option>
        {milestones.map((m) => (
          <option key={m.id} value={m.id}>
            {m.weekNo !== null ? `สัปดาห์ที่ ${m.weekNo} · ` : ""}
            {m.title}
          </option>
        ))}
      </select>
    </label>
  )
}
