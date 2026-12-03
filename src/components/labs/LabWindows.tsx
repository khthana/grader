"use client"

import { useEffect, useState } from "react"
import { useToast } from "@/components/shell/ToastProvider"
import { toLocalInput } from "@/components/graded-quizzes/local-time"
import { formatTimes } from "@/lib/time/format"
import { editedTimes } from "@/components/windows/edited-times"
import { WindowEditor, WindowLine } from "@/components/windows/WindowLine"
import type { LabWindowRow } from "@/lib/labs/windows"
import { windowSummary } from "@/lib/windows/summary"
import { LabWindowStateBadge } from "./LabWindowStateBadge"

type Draft = { opensAt: string; dueAt: string; closesAt: string }
type Field = keyof Draft
type WindowChange = { groupKey: string } & Partial<Record<Field, string | null>>
/** The one Group line being edited. */
type Editing = { groupKey: string; draft: Draft }

const TIME_FIELDS = [
  { key: "opensAt", label: "เวลาเปิด" },
  { key: "dueAt", label: "กำหนดส่ง" },
  { key: "closesAt", label: "เวลาปิด" },
] as const
const TIME_KEYS = TIME_FIELDS.map((f) => f.key)

const draftOf = (g: LabWindowRow): Draft => ({
  opensAt: toLocalInput(g.opensAt),
  dueAt: toLocalInput(g.dueAt),
  closesAt: toLocalInput(g.closesAt),
})

/**
 * Lab Windows per Group (#161), compact (#192): one summary line per Group —
 * state (ส่งช้า included), open – due – close, a quick open / close — and ✎ edits
 * that line in place, one at a time. Opening needs the current Version's Fixtures
 * to have passed — the route says so (409) otherwise. Instructor/Admin only.
 */
export function LabWindows({ courseSlug, labId }: { courseSlug: string; labId: number }) {
  const { notify } = useToast()
  const [rows, setRows] = useState<LabWindowRow[] | null>(null)
  const [editing, setEditing] = useState<Editing | null>(null)
  const [busy, setBusy] = useState(false)
  const api = `/api/courses/${courseSlug}/labs/${labId}/windows`

  useEffect(() => {
    let cancelled = false
    fetch(api)
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => {
        if (!cancelled && body) setRows(body.groups)
      })
    return () => {
      cancelled = true
    }
  }, [api])

  async function save(windows: WindowChange[], success: string) {
    setBusy(true)
    const res = await fetch(api, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ windows }),
    })
    setBusy(false)
    const body = await res.json().catch(() => ({}))
    if (!res.ok) return notify("error", body.error ?? "บันทึกไม่สำเร็จ")
    setRows(body.groups)
    setEditing(null)
    notify("success", success)
  }

  if (!rows) return <p className="text-sm text-slate-400">กำลังโหลดช่วงเวลาส่งงาน...</p>

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4">
      <h2 className="text-sm font-medium text-slate-600">ช่วงเวลาส่งงาน (แยกตามกลุ่ม)</h2>
      <p className="mt-0.5 text-xs text-slate-400">
        นักศึกษาเห็น Lab เมื่อช่วงเวลาของกลุ่มตนเปิดแล้ว · หลังกำหนดส่งยังส่งได้แต่นับว่าส่งช้า · หลังเวลาปิดส่งไม่ได้ ·
        เปิดได้เมื่อ Version ปัจจุบันตรวจ fixtures ผ่านแล้ว
      </p>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[600px] text-sm">
          <tbody>
            {rows.map((g) => (
              <tr key={g.groupKey} className="border-b border-gray-100 last:border-0">
                <td className="w-px whitespace-nowrap py-1.5 pr-3 font-medium text-slate-700">{g.label}</td>
                <td className="py-1.5">
                  {editing?.groupKey === g.groupKey ? (
                    <WindowEditor
                      fields={TIME_FIELDS}
                      draft={editing.draft}
                      busy={busy}
                      onDraft={(patch) => setEditing({ ...editing, draft: { ...editing.draft, ...patch } })}
                      onSave={() => save([{ groupKey: g.groupKey, ...editedTimes(g, editing.draft, TIME_KEYS) }], `บันทึกช่วงเวลา ${g.label} แล้ว`)}
                      onApplyAll={() =>
                        save(
                          rows.map((r) => ({ groupKey: r.groupKey, ...editedTimes(r, editing.draft, TIME_KEYS) })),
                          "ใช้ช่วงเวลานี้กับทุกกลุ่มแล้ว"
                        )
                      }
                      onCancel={() => setEditing(null)}
                    />
                  ) : (
                    <WindowLine
                      badge={<LabWindowStateBadge state={g.state} />}
                      summary={windowSummary(
                        { state: g.state, times: [g.opensAt, g.dueAt, g.closesAt] },
                        true,
                        formatTimes
                      )}
                      where={g.label}
                      canManage
                      // Another line is being edited: lock this one so that draft is kept.
                      busy={busy || editing !== null}
                      onEdit={() => setEditing({ groupKey: g.groupKey, draft: draftOf(g) })}
                      onOpenNow={() => save([{ groupKey: g.groupKey, opensAt: "now" }], `เปิดรับงาน ${g.label} แล้ว`)}
                      onCloseNow={() =>
                        save(
                          [
                            {
                              groupKey: g.groupKey,
                              closesAt: "now",
                              // Closing now before the Due Date brings the Due Date to now too.
                              ...(g.dueAt !== null && new Date(g.dueAt) > new Date() ? { dueAt: "now" } : {}),
                            },
                          ],
                          `ปิดรับงาน ${g.label} แล้ว`
                        )
                      }
                    />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

