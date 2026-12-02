"use client"

import { useCallback, useEffect, useState } from "react"
import { useToast } from "@/components/shell/ToastProvider"
import { fromLocalInput, toLocalInput } from "@/components/graded-quizzes/local-time"
import type { LabWindowRow } from "@/lib/labs/windows"
import { LabWindowStateBadge } from "./LabWindowStateBadge"

type Draft = { opensAt: string; dueAt: string; closesAt: string }
type Field = keyof Draft

const FIELDS: { key: Field; label: string }[] = [
  { key: "opensAt", label: "เปิด" },
  { key: "dueAt", label: "กำหนดส่ง" },
  { key: "closesAt", label: "ปิด" },
]

const button =
  "rounded-md border border-gray-300 px-2 py-1 text-xs text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"

/**
 * Lab Windows per Group (#161): open / Due Date / Close Date. Opening needs the
 * current Version's Fixtures to have passed — the route says so (409) otherwise.
 */
export function LabWindows({ courseSlug, labId }: { courseSlug: string; labId: number }) {
  const { notify } = useToast()
  const [rows, setRows] = useState<LabWindowRow[] | null>(null)
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const [busy, setBusy] = useState(false)
  const api = `/api/courses/${courseSlug}/labs/${labId}/windows`

  const apply = useCallback((groups: LabWindowRow[]) => {
    setRows(groups)
    setDrafts(
      Object.fromEntries(
        groups.map((g) => [
          g.groupKey,
          { opensAt: toLocalInput(g.opensAt), dueAt: toLocalInput(g.dueAt), closesAt: toLocalInput(g.closesAt) },
        ])
      )
    )
  }, [])

  useEffect(() => {
    let cancelled = false
    fetch(api)
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => {
        if (!cancelled && body) apply(body.groups)
      })
    return () => {
      cancelled = true
    }
  }, [api, apply])

  async function save(change: Record<string, string | null>, success: string) {
    setBusy(true)
    const res = await fetch(api, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ windows: [change] }),
    })
    setBusy(false)
    const body = await res.json().catch(() => ({}))
    if (!res.ok) return notify("error", body.error ?? "บันทึกไม่สำเร็จ")
    apply(body.groups)
    notify("success", success)
  }

  if (!rows) return <p className="text-sm text-slate-400">กำลังโหลดช่วงเวลาส่งงาน...</p>

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-5">
      <h2 className="text-sm font-medium text-slate-600">ช่วงเวลาส่งงาน (แยกตามกลุ่ม)</h2>
      <p className="mt-1 text-xs text-slate-400">
        นักศึกษาเห็น Lab เมื่อช่วงเวลาของกลุ่มตนเปิดแล้ว · หลังกำหนดส่งยังส่งได้แต่นับว่าส่งช้า · หลังเวลาปิดส่งไม่ได้ ·
        เปิดได้เมื่อ Version ปัจจุบันตรวจ fixtures ผ่านแล้ว
      </p>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[760px] text-sm">
          <thead>
            <tr className="border-b border-gray-200 text-left text-slate-500">
              <th className="py-2 pr-3 font-medium">กลุ่ม</th>
              <th className="px-3 py-2 font-medium">สถานะ</th>
              <th className="px-3 py-2 font-medium">ช่วงเวลา</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((g) => {
              const draft = drafts[g.groupKey]
              // Only the fields edited are sent — an untouched one keeps its stored
              // instant (the input shows minutes; resending it would move it).
              const change = (patch: Partial<Record<Field, string | null>> = {}) => {
                const edited: Record<string, string | null> = { groupKey: g.groupKey }
                for (const { key } of FIELDS) {
                  if (draft[key] !== toLocalInput(g[key])) edited[key] = fromLocalInput(draft[key])
                }
                return { ...edited, ...patch }
              }
              // Closing now before the Due Date brings the Due Date to now too.
              const closeNow = () =>
                change({ closesAt: "now", ...(g.dueAt !== null && new Date(g.dueAt) > new Date() ? { dueAt: "now" } : {}) })
              return (
                <tr key={g.groupKey} className="border-b border-gray-100 align-top last:border-0">
                  <td className="py-3 pr-3 font-medium text-slate-700">{g.label}</td>
                  <td className="px-3 py-3">
                    <LabWindowStateBadge state={g.state} />
                  </td>
                  <td className="px-3 py-3">
                    <div className="flex flex-wrap gap-2">
                      {FIELDS.map((field) => (
                        <label key={field.key} className="flex items-center gap-2 text-xs text-slate-500">
                          {field.label}
                          <input
                            type="datetime-local"
                            value={draft[field.key]}
                            onChange={(e) =>
                              setDrafts((d) => ({ ...d, [g.groupKey]: { ...d[g.groupKey], [field.key]: e.target.value } }))
                            }
                            className="rounded-md border border-gray-300 px-2 py-1 text-slate-700"
                          />
                        </label>
                      ))}
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      <button disabled={busy} className={button} onClick={() => save(change(), `บันทึกช่วงเวลา ${g.label} แล้ว`)}>
                        บันทึก
                      </button>
                      {g.state === "not-open" && (
                        <button
                          disabled={busy}
                          className={button}
                          onClick={() => save(change({ opensAt: "now" }), `เปิดรับงาน ${g.label} แล้ว`)}
                        >
                          เปิดตอนนี้
                        </button>
                      )}
                      {(g.state === "open" || g.state === "late") && (
                        <button
                          disabled={busy}
                          className={button}
                          onClick={() => save(closeNow(), `ปิดรับงาน ${g.label} แล้ว`)}
                        >
                          ปิดตอนนี้
                        </button>
                      )}
                    </div>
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
