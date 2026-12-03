"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { FaTrash } from "react-icons/fa"
import { ConfirmDialog } from "@/components/shell/ConfirmDialog"
import { ResetButton } from "@/components/reset/ResetButton"
import { useResetBump } from "@/components/reset/ResetScope"
import { useToast } from "@/components/shell/ToastProvider"
import { WeekSelect, type WeekOption } from "./WeekSelect"

/** A manager's controls on a Lab page: the Week label, Reset (#207) and delete. */
export function LabActions({
  courseSlug,
  coursePath,
  labId,
  title,
  weekId,
  weeks,
}: {
  courseSlug: string
  coursePath: string
  labId: number
  title: string
  weekId: number | null
  weeks: WeekOption[]
}) {
  const router = useRouter()
  const { notify } = useToast()
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const reloadPanels = useResetBump()
  const url = `/api/courses/${courseSlug}/labs/${labId}`

  async function setWeek(value: number | null) {
    const res = await fetch(url, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ weekId: value }),
    })
    if (!res.ok) notify("error", "บันทึกสัปดาห์ไม่สำเร็จ")
    router.refresh()
  }

  async function remove() {
    setBusy(true)
    const res = await fetch(url, { method: "DELETE" })
    setBusy(false)
    setConfirming(false)
    if (!res.ok) return notify("error", "ลบไม่สำเร็จ")
    notify("success", `ลบ Lab "${title}" แล้ว`)
    router.push(`${coursePath}/labs`)
    router.refresh()
  }

  return (
    <div className="flex flex-wrap items-center gap-3">
      <WeekSelect weeks={weeks} value={weekId} onChange={setWeek} />
      <ResetButton
        resetUrl={`${url}/reset`}
        clears="เวลาเปิด–ปิดทุกกลุ่ม การขยายเวลารายคน และคะแนน manual ที่ให้ไว้"
        keeps="Lab, Version และผลตรวจ fixtures"
        onReset={reloadPanels}
      />
      <button
        onClick={() => setConfirming(true)}
        className="inline-flex items-center gap-2 rounded-lg border border-red-200 px-3 py-1.5 text-sm text-red-600 transition hover:bg-red-50"
      >
        <FaTrash className="h-3 w-3" />
        ลบ Lab
      </button>
      {confirming && (
        <ConfirmDialog
          title="ลบ Lab"
          message={`ลบ "${title}" พร้อมทุก Version และงานในคิว — ย้อนกลับไม่ได้`}
          onConfirm={remove}
          onCancel={() => setConfirming(false)}
          busy={busy}
        />
      )}
    </div>
  )
}
