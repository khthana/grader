"use client"

import { useState } from "react"
import { useToast } from "@/components/shell/ToastProvider"
import { checkText, deductionText, FULL_DEDUCTION, LOWERED_PERCENTS, type MilestoneDeduction } from "@/lib/labs/deduction"

/**
 * The review page's Milestone Deduction (#220): the Student's Check score and
 * deduction; a failed Check's 30% may be lowered to 20, 10 or 0% with a reason,
 * or put back to 30%.
 */
export function MilestoneDeductionPanel({
  api,
  userId,
  deduction,
  total,
  onChanged,
}: {
  /** `/api/courses/{slug}/labs/{lid}` */
  api: string
  userId: number
  deduction: MilestoneDeduction
  /** The Counted submission's points after the deduction; null when another submission is shown or none is scored. */
  total: number | null
  /** Called after a change, to read the review again. */
  onChanged: () => void
}) {
  const { notify } = useToast()
  const [percent, setPercent] = useState<number>(deduction.percent === FULL_DEDUCTION ? 0 : deduction.percent)
  const [reason, setReason] = useState(deduction.reason ?? "")
  const [busy, setBusy] = useState(false)

  async function send(method: "PUT" | "DELETE") {
    setBusy(true)
    const res = await fetch(`${api}/deductions/${userId}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: method === "PUT" ? JSON.stringify({ percent, reason }) : undefined,
    })
    setBusy(false)
    const body = await res.json().catch(() => ({}))
    if (!res.ok) return notify("error", body.error ?? "บันทึกไม่สำเร็จ")
    notify("success", method === "PUT" ? "ปรับส่วนลดแล้ว" : `กลับเป็นหัก ${FULL_DEDUCTION}% แล้ว`)
    onChanged()
  }

  const tone =
    deduction.status === "failed" ? "border-red-200 bg-red-50" : deduction.status === "waiting" ? "border-amber-200 bg-amber-50" : "border-gray-200 bg-white"

  return (
    <section className={`rounded-xl border p-4 text-sm ${tone}`}>
      <h3 className="font-medium text-slate-800">Milestone Deduction</h3>
      <p className="mt-1 text-slate-700">
        {checkText(deduction) && <span className="mr-3">{checkText(deduction)}</span>}
        <span className="font-medium">{deductionText(deduction)}</span>
        {deduction.status === "passed" && <span className="ml-2 text-xs text-slate-500">(ล็อก — ปรับไม่ได้)</span>}
        {total !== null && <span className="ml-3">คะแนนรวมหลังหัก {total}</span>}
      </p>
      {deduction.adjustable && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1">
            ลดเหลือ
            <select
              value={percent}
              onChange={(e) => setPercent(Number(e.target.value))}
              className="rounded-lg border border-gray-300 bg-white px-2 py-1"
            >
              {LOWERED_PERCENTS.map((p) => (
                <option key={p} value={p}>
                  {p}%
                </option>
              ))}
            </select>
          </label>
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="เหตุผล (จำเป็น) เช่น ลาป่วย"
            className="min-w-48 flex-1 rounded-lg border border-gray-300 bg-white px-2 py-1"
          />
          <button
            onClick={() => send("PUT")}
            disabled={busy || !reason.trim()}
            className="rounded-lg bg-primary px-3 py-1 text-white transition hover:bg-primary-hover disabled:opacity-50"
          >
            บันทึก
          </button>
          {deduction.percent !== FULL_DEDUCTION && (
            <button
              onClick={() => send("DELETE")}
              disabled={busy}
              className="rounded-lg border border-gray-300 bg-white px-3 py-1 text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
            >
              กลับเป็น {FULL_DEDUCTION}%
            </button>
          )}
        </div>
      )}
    </section>
  )
}
