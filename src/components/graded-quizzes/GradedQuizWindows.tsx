"use client"

import { useCallback, useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { useToast } from "@/components/shell/ToastProvider"
import { RoundStateBadge } from "@/components/quizzes/RoundStateBadge"
import type { SittingWindowRow } from "@/lib/graded-quizzes/windows"
import { fromLocalInput, toLocalInput } from "./local-time"

type Draft = { opensAt: string; closesAt: string }
type WindowChange = { groupKey: string; opensAt?: string | null; closesAt?: string | null }

interface WindowsBody {
  groups: SittingWindowRow[]
  timeLimitMin: number
  fileTimeLimitMin: number
  timeLimitOverrideMin: number | null
  /** An open Sitting runs on a Version verified with another compiler / Valgrind (#181). */
  toolchainWarning: string | null
}

const button =
  "rounded-md border border-gray-300 px-2 py-1 text-xs text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"

/** Sitting Windows per Group (#136): staff open/close each Group's sitting and read its Access Code. */
export function GradedQuizWindows({
  courseSlug,
  gradedQuizId,
  canManage,
}: {
  courseSlug: string
  gradedQuizId: number
  canManage: boolean
}) {
  const router = useRouter()
  const { notify } = useToast()
  const [data, setData] = useState<WindowsBody | null>(null)
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const [limitDraft, setLimitDraft] = useState("")
  const [busy, setBusy] = useState(false)
  const api = `/api/courses/${courseSlug}/graded-quizzes/${gradedQuizId}/windows`

  const apply = useCallback((body: WindowsBody) => {
    setData(body)
    setLimitDraft(String(body.timeLimitMin))
    setDrafts(
      Object.fromEntries(
        body.groups.map((g) => [g.groupKey, { opensAt: toLocalInput(g.opensAt), closesAt: toLocalInput(g.closesAt) }])
      )
    )
  }, [])

  useEffect(() => {
    let cancelled = false
    fetch(api)
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => {
        if (!cancelled && body) apply(body)
      })
    return () => {
      cancelled = true
    }
  }, [api, apply])

  async function save(payload: { windows?: WindowChange[]; timeLimitMin?: number | null }, success: string) {
    setBusy(true)
    const res = await fetch(api, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    })
    setBusy(false)
    const body = await res.json().catch(() => ({}))
    if (!res.ok) return notify("error", body.error ?? "บันทึกไม่สำเร็จ")
    apply(body)
    notify("success", success)
    if (body.warning) notify("warning", body.warning) // opened on another Verifier image, or with it down (#179)
    router.refresh()
  }

  if (!data) return <p className="text-sm text-slate-400">กำลังโหลดหน้าต่างสอบ...</p>

  const setDraft = (groupKey: string, patch: Partial<Draft>) =>
    setDrafts((d) => ({ ...d, [groupKey]: { ...d[groupKey], ...patch } }))

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-5">
      {data.toolchainWarning && (
        <p className="mb-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {data.toolchainWarning}
        </p>
      )}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-sm font-medium text-slate-600">หน้าต่างสอบ (แยกตามกลุ่ม)</h2>
          <p className="mt-1 text-xs text-slate-400">
            เปิดหน้าต่างแล้วระบบสุ่มรหัสเข้าสอบ 4 หลักใหม่ทุกครั้ง · ปิดหน้าต่างแล้ว attempt ที่ยังทำอยู่ของกลุ่มนั้นจบที่เวลาปิด
          </p>
        </div>
        <label className="flex items-center gap-2 text-sm text-slate-600">
          เวลาต่อคน
          <input
            type="number"
            min={1}
            max={600}
            value={limitDraft}
            disabled={!canManage || busy}
            onChange={(e) => setLimitDraft(e.target.value)}
            className="w-20 rounded-md border border-gray-300 px-2 py-1 text-right"
          />
          นาที
          {canManage && (
            <button
              disabled={busy || Number(limitDraft) === data.timeLimitMin}
              onClick={() => save({ timeLimitMin: Number(limitDraft) }, "บันทึกเวลาต่อคนแล้ว")}
              className={button}
            >
              บันทึก
            </button>
          )}
          {canManage && data.timeLimitOverrideMin !== null && (
            <button
              disabled={busy}
              onClick={() => save({ timeLimitMin: null }, `ใช้เวลาตามไฟล์ (${data.fileTimeLimitMin} นาที) แล้ว`)}
              className={button}
            >
              ใช้ตามไฟล์ ({data.fileTimeLimitMin})
            </button>
          )}
        </label>
      </div>

      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[720px] text-sm">
          <thead>
            <tr className="border-b border-gray-200 text-left text-slate-500">
              <th className="py-2 pr-3 font-medium">กลุ่ม</th>
              <th className="px-3 py-2 font-medium">สถานะ</th>
              <th className="px-3 py-2 font-medium">รหัสเข้าสอบ</th>
              <th className="px-3 py-2 font-medium">ช่วงเวลา</th>
            </tr>
          </thead>
          <tbody>
            {data.groups.map((g) => {
              const draft = drafts[g.groupKey]
              const closePassed = g.closesAt !== null && new Date(g.closesAt) <= new Date()
              return (
                <tr key={g.groupKey} className="border-b border-gray-100 align-top last:border-0">
                  <td className="py-3 pr-3 font-medium text-slate-700">{g.label}</td>
                  <td className="px-3 py-3">
                    <RoundStateBadge state={g.state} />
                  </td>
                  <td className="px-3 py-3">
                    {g.accessCode && g.state !== "closed" ? (
                      <span className="font-mono text-2xl font-semibold tracking-[0.3em] text-primary">
                        {g.accessCode}
                      </span>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                  <td className="px-3 py-3">
                    {canManage ? (
                      <div className="flex flex-col gap-2">
                        <div className="flex flex-wrap gap-2">
                          <label className="flex items-center gap-2 text-xs text-slate-500">
                            เปิด
                            <input
                              type="datetime-local"
                              value={draft.opensAt}
                              onChange={(e) => setDraft(g.groupKey, { opensAt: e.target.value })}
                              className="rounded-md border border-gray-300 px-2 py-1 text-slate-700"
                            />
                          </label>
                          <label className="flex items-center gap-2 text-xs text-slate-500">
                            ปิด
                            <input
                              type="datetime-local"
                              value={draft.closesAt}
                              onChange={(e) => setDraft(g.groupKey, { closesAt: e.target.value })}
                              className="rounded-md border border-gray-300 px-2 py-1 text-slate-700"
                            />
                          </label>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            disabled={busy}
                            className={button}
                            onClick={() =>
                              save(
                                {
                                  windows: [
                                    {
                                      groupKey: g.groupKey,
                                      opensAt: fromLocalInput(draft.opensAt),
                                      closesAt: fromLocalInput(draft.closesAt),
                                    },
                                  ],
                                },
                                `บันทึกหน้าต่าง ${g.label} แล้ว`
                              )
                            }
                          >
                            บันทึก
                          </button>
                          {g.state !== "open" && (
                            <button
                              disabled={busy}
                              className={button}
                              onClick={() =>
                                save(
                                  // Reopening after a close starts with no close time — set one later.
                                  { windows: [{ groupKey: g.groupKey, opensAt: "now", ...(closePassed ? { closesAt: null } : {}) }] },
                                  `เปิดหน้าต่าง ${g.label} แล้ว`
                                )
                              }
                            >
                              เปิดตอนนี้
                            </button>
                          )}
                          {g.state === "open" && (
                            <button
                              disabled={busy}
                              className={button}
                              onClick={() =>
                                save({ windows: [{ groupKey: g.groupKey, closesAt: "now" }] }, `ปิดหน้าต่าง ${g.label} แล้ว`)
                              }
                            >
                              ปิดตอนนี้
                            </button>
                          )}
                        </div>
                      </div>
                    ) : (
                      <p className="text-xs text-slate-500">
                        เปิด: {g.opensAt ? new Date(g.opensAt).toLocaleString("th-TH") : "—"}
                        <br />
                        ปิด: {g.closesAt ? new Date(g.closesAt).toLocaleString("th-TH") : "—"}
                      </p>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
