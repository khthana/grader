"use client"

import { useState } from "react"
import { deductionText } from "@/lib/labs/deduction"
import Link from "next/link"
import { ConfirmDialog } from "@/components/shell/ConfirmDialog"
import { useToast } from "@/components/shell/ToastProvider"
import type { LabReview } from "@/lib/labs/review-loader"
import { matchesReviewFilter, REVIEW_FILTERS, type ReviewFilter, type ReviewRow } from "@/lib/labs/review"
import { fullName } from "@/lib/users/name"
import { canScore } from "@/lib/labs/manual"

const STATE_BADGES: Record<ReviewRow["state"], { label: string; className: string }> = {
  "not-submitted": { label: "ยังไม่ส่ง", className: "bg-slate-100 text-slate-500" },
  pending: { label: "รอตรวจ", className: "bg-amber-100 text-amber-700" },
  reviewed: { label: "ตรวจแล้ว", className: "bg-green-100 text-green-700" },
}

const time = (iso: string) => new Date(iso).toLocaleString("th-TH", { dateStyle: "short", timeStyle: "short" })

/**
 * The class table of a Lab's review (#162): every Student with their Counted
 * Lab Submission, filterable; ticking checked rows gives them full manual
 * points at once ("ให้คะแนนผู้สอนเต็ม", after a confirm).
 */
export function LabReviewTable({
  courseSlug,
  reviewPath,
  labId,
  initial,
}: {
  courseSlug: string
  /** `…/labs/{lid}/review` — each row links to `{reviewPath}/{userId}`. */
  reviewPath: string
  labId: number
  initial: LabReview
}) {
  const { notify } = useToast()
  const [review, setReview] = useState(initial)
  const [filter, setFilter] = useState<ReviewFilter>("all")
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)

  const rows = review.rows.filter((r) => matchesReviewFilter(r, filter))
  const selectable = (r: ReviewRow) => r.submissionId !== null && r.status !== null && canScore({ status: r.status })
  const shownSelectable = rows.filter(selectable)
  const allTicked = shownSelectable.length > 0 && shownSelectable.every((r) => selected.has(r.submissionId!))
  const hasManual = review.items.length > 0
  const fullManual = review.items.reduce((sum, i) => sum + i.points, 0)

  const toggle = (id: number) =>
    setSelected((s) => {
      const next = new Set(s)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  const toggleAll = () =>
    setSelected((s) => {
      const next = new Set(s)
      for (const r of shownSelectable) {
        if (allTicked) next.delete(r.submissionId!)
        else next.add(r.submissionId!)
      }
      return next
    })

  async function giveFull() {
    setBusy(true)
    const res = await fetch(`/api/courses/${courseSlug}/labs/${labId}/manual-scores/bulk`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ submissionIds: [...selected] }),
    })
    const body = await res.json().catch(() => ({}))
    if (res.ok) {
      const fresh = await fetch(`/api/courses/${courseSlug}/labs/${labId}/review`)
      if (fresh.ok) setReview(await fresh.json())
      setSelected(new Set())
      notify("success", `ให้คะแนนผู้สอนเต็ม ${body.scored} งานแล้ว`)
    } else {
      notify("error", body.error ?? "บันทึกไม่สำเร็จ")
    }
    setBusy(false)
    setConfirming(false)
  }

  return (
    <div className="rounded-xl border border-gray-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 p-4">
        <div className="flex flex-wrap gap-2">
          {REVIEW_FILTERS.map((f) => (
            <button
              key={f.value}
              onClick={() => setFilter(f.value)}
              className={`rounded-full px-3 py-1 text-sm transition ${
                filter === f.value ? "bg-primary text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
              }`}
            >
              {f.label} ({review.rows.filter((r) => matchesReviewFilter(r, f.value)).length})
            </button>
          ))}
        </div>
        {hasManual && (
          <button
            onClick={() => setConfirming(true)}
            disabled={selected.size === 0}
            className="rounded-lg bg-secondary px-4 py-2 text-sm text-white transition hover:bg-secondary-hover disabled:opacity-50"
          >
            ให้คะแนนผู้สอนเต็ม กับที่เลือก ({selected.size})
          </button>
        )}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-slate-500">
            <tr>
              {hasManual && (
                <th className="w-8 px-3 py-2">
                  <input type="checkbox" checked={allTicked} onChange={toggleAll} aria-label="เลือกทั้งหมด" />
                </th>
              )}
              <th className="px-3 py-2">รหัส</th>
              <th className="px-3 py-2">ชื่อ</th>
              <th className="px-3 py-2">กลุ่ม</th>
              <th className="px-3 py-2">เวลาส่ง</th>
              <th className="px-3 py-2 text-right">อัตโนมัติ</th>
              <th className="px-3 py-2 text-right">hint</th>
              {hasManual && <th className="px-3 py-2 text-right">คะแนนผู้สอน (เต็ม {fullManual})</th>}
              <th className="px-3 py-2">สถานะ</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.userId} className="border-t border-gray-100 hover:bg-slate-50">
                {hasManual && (
                  <td className="px-3 py-2">
                    {selectable(r) && (
                      <input
                        type="checkbox"
                        checked={selected.has(r.submissionId!)}
                        onChange={() => toggle(r.submissionId!)}
                        aria-label={`เลือก ${r.idCode ?? r.name}`}
                      />
                    )}
                  </td>
                )}
                <td className="px-3 py-2 text-slate-500">{r.idCode ?? "—"}</td>
                <td className="px-3 py-2">
                  <Link href={`${reviewPath}/${r.userId}`} className="text-secondary hover:underline">
                    {fullName(r)}
                  </Link>
                </td>
                <td className="px-3 py-2 text-slate-500">{r.groupKey || "—"}</td>
                <td className="px-3 py-2 text-slate-500">
                  {r.submittedAt ? time(r.submittedAt) : "—"}
                  {r.isLate && <span className="ml-2 rounded bg-red-100 px-1.5 py-0.5 text-xs text-red-700">ส่งช้า</span>}
                  {r.extended && <span className="ml-2 rounded bg-sky-100 px-1.5 py-0.5 text-xs text-sky-700">ขยายเวลา</span>}
                  {r.status && r.status !== "checked" && (
                    <span className="ml-2 text-xs text-slate-400">
                      {r.status === "error" ? "ตรวจไม่สำเร็จ" : "กำลังตรวจ…"}
                    </span>
                  )}
                </td>
                <td className="px-3 py-2 text-right">
                  {r.autoTotal ?? "—"}
                  {r.buildFailed && <span className="ml-2 text-xs text-red-600">build ไม่ผ่าน</span>}
                  {r.penalties.length > 0 && (
                    <span title={r.penalties.join("\n")} className="ml-2 rounded bg-red-100 px-1.5 py-0.5 text-xs text-red-700">
                      หักคะแนน
                    </span>
                  )}
                  {r.deduction && (r.deduction.status === "failed" || r.deduction.status === "waiting") && (
                    <span
                      className={`ml-2 rounded px-1.5 py-0.5 text-xs ${
                        r.deduction.status === "failed" ? "bg-red-100 text-red-700" : "bg-amber-100 text-amber-800"
                      }`}
                    >
                      {deductionText(r.deduction)}
                    </span>
                  )}
                  {r.milestoneTotal !== null && (
                    <span className="ml-2 text-xs text-slate-500" title="คะแนนรวมหลังหักทั้งหมด">
                      รวม {r.milestoneTotal}
                    </span>
                  )}
                </td>
                <td className={`px-3 py-2 text-right ${r.hintCount ? "font-medium text-amber-700" : "text-slate-500"}`}>
                  {r.hintCount ?? "—"}
                </td>
                {hasManual && <td className="px-3 py-2 text-right">{r.manualTotal ?? "—"}</td>}
                <td className="px-3 py-2">
                  <span className={`rounded-full px-2 py-0.5 text-xs ${STATE_BADGES[r.state].className}`}>
                    {STATE_BADGES[r.state].label}
                  </span>
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={9} className="px-3 py-6 text-center text-slate-400">
                  ไม่มีนักศึกษาในตัวกรองนี้
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {confirming && (
        <ConfirmDialog
          title="ให้คะแนนผู้สอนเต็ม"
          message={`ให้คะแนนผู้สอนเต็ม (${review.items.map((i) => `${i.id} ${i.points}`).join(", ")}) กับ ${selected.size} งานที่เลือก — คะแนนผู้สอน เดิมของงานเหล่านั้นจะถูกแทนที่`}
          confirmLabel="ให้คะแนน"
          busy={busy}
          onConfirm={giveFull}
          onCancel={() => setConfirming(false)}
        />
      )}
    </div>
  )
}
