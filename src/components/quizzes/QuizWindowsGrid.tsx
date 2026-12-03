"use client"

import { useEffect, useState } from "react"
import { FaPen } from "react-icons/fa"
import { useToast } from "@/components/shell/ToastProvider"
import { QUIZ_ROUNDS, QUIZ_ROUND_LABEL, type QuizRound } from "@/lib/quizzes/round-window"
import { RoundStateBadge } from "./RoundStateBadge"
import type { WindowGridRow, WindowSlot } from "@/lib/quizzes/windows"
import { windowSummary } from "@/lib/windows/summary"
import { formatInstant, fromLocalInput, toLocalInput } from "@/components/graded-quizzes/local-time"

const ROUNDS = QUIZ_ROUNDS.map((round) => ({ round, label: QUIZ_ROUND_LABEL[round] }))

type Draft = { opensAt: string; closesAt: string }
type WindowChange = { round: QuizRound; groupKey: string; opensAt?: string | null; closesAt?: string | null }
/** The one line being edited — a Group × round. */
type Editing = { round: QuizRound; groupKey: string; draft: Draft }

const button =
  "rounded-md border border-gray-300 px-2 py-0.5 text-xs text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
const input = "rounded-md border border-gray-300 px-1.5 py-0.5 text-xs text-slate-700"

/**
 * Round Windows per Group (#91), compact (#190): one summary line per Group ×
 * round — state, open – close, a quick open / close — and ✎ edits that line in
 * place. One line edits at a time.
 */
export function QuizWindowsGrid({
  courseSlug,
  quizId,
  canManage,
}: {
  courseSlug: string
  quizId: number
  canManage: boolean
}) {
  const { notify } = useToast()
  const [rows, setRows] = useState<WindowGridRow[] | null>(null)
  const [editing, setEditing] = useState<Editing | null>(null)
  const [busy, setBusy] = useState(false)

  const api = `/api/courses/${courseSlug}/quizzes/${quizId}/windows`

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
    if (res.ok) {
      setRows(body.groups)
      setEditing(null)
      notify("success", success)
    } else {
      notify("error", body.error ?? "บันทึกช่วงเวลาไม่สำเร็จ")
    }
  }

  function startEditing(round: QuizRound, groupKey: string, slot: WindowSlot) {
    setEditing({ round, groupKey, draft: { opensAt: toLocalInput(slot.opensAt), closesAt: toLocalInput(slot.closesAt) } })
  }

  if (!rows) return <p className="text-sm text-slate-400">กำลังโหลดช่วงเวลา...</p>

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4">
      <h2 className="text-sm font-medium text-slate-600">ช่วงเวลาทำ Pre/Post-test (แยกตามกลุ่ม)</h2>
      <p className="mt-0.5 text-xs text-slate-400">
        Pre-test และ Post-test ของกลุ่มเดียวกันต้องไม่ทับกัน · Post-test เริ่มได้ตั้งแต่เวลาที่ Pre-test ปิด
      </p>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className="border-b border-gray-200 text-left text-xs text-slate-500">
              <th className="py-1.5 pr-3 font-medium">กลุ่ม</th>
              {ROUNDS.map(({ round, label }) => (
                <th key={round} className="px-2 py-1.5 font-medium">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.groupKey} className="border-b border-gray-100 last:border-0">
                <td className="whitespace-nowrap py-1.5 pr-3 font-medium text-slate-700">{row.label}</td>
                {ROUNDS.map(({ round, label }) => {
                  const slot = row.windows[round]
                  const isEditing = editing?.round === round && editing.groupKey === row.groupKey
                  const where = `${label} ${row.label}`
                  return (
                    <td key={round} className="px-2 py-1.5">
                      {isEditing ? (
                        <WindowEditor
                          draft={editing.draft}
                          busy={busy}
                          onDraft={(patch) => setEditing({ ...editing, draft: { ...editing.draft, ...patch } })}
                          onSave={() =>
                            save(
                              [{ round, groupKey: row.groupKey, ...toChange(editing.draft) }],
                              `บันทึก ${where} แล้ว`
                            )
                          }
                          onApplyAll={() =>
                            save(
                              rows.map((r) => ({ round, groupKey: r.groupKey, ...toChange(editing.draft) })),
                              `ใช้ช่วงเวลา ${label} กับทุกกลุ่มแล้ว`
                            )
                          }
                          onCancel={() => setEditing(null)}
                        />
                      ) : (
                        <WindowLine
                          slot={slot}
                          where={where}
                          canManage={canManage}
                          // Another line is being edited: lock this one so its draft isn't dropped.
                          busy={busy || editing !== null}
                          onEdit={() => startEditing(round, row.groupKey, slot)}
                          onOpenNow={() =>
                            save([{ round, groupKey: row.groupKey, opensAt: "now" }], `เปิด ${where} แล้ว`)
                          }
                          onCloseNow={() =>
                            save([{ round, groupKey: row.groupKey, closesAt: "now" }], `ปิด ${where} แล้ว`)
                          }
                        />
                      )}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

const toChange = (d: Draft) => ({ opensAt: fromLocalInput(d.opensAt), closesAt: fromLocalInput(d.closesAt) })

function WindowLine({
  slot,
  where,
  canManage,
  busy,
  onEdit,
  onOpenNow,
  onCloseNow,
}: {
  slot: WindowSlot
  /** The Group and round, for the buttons' labels. */
  where: string
  canManage: boolean
  busy: boolean
  onEdit: () => void
  onOpenNow: () => void
  onCloseNow: () => void
}) {
  const { range, quickAction } = windowSummary({ state: slot.state, times: [slot.opensAt, slot.closesAt] }, canManage, formatInstant)
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <RoundStateBadge state={slot.state} />
      <span className="whitespace-nowrap text-xs text-slate-600">{range}</span>
      {quickAction === "open-now" && (
        <button onClick={onOpenNow} disabled={busy} className={button} title="เปิดเดี๋ยวนี้" aria-label={`เปิดเดี๋ยวนี้ ${where}`}>
          เปิด
        </button>
      )}
      {quickAction === "close-now" && (
        <button onClick={onCloseNow} disabled={busy} className={button} title="ปิดเดี๋ยวนี้" aria-label={`ปิดเดี๋ยวนี้ ${where}`}>
          ปิด
        </button>
      )}
      {canManage && (
        <button
          onClick={onEdit}
          disabled={busy}
          className="rounded p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50"
          title="แก้ช่วงเวลา"
          aria-label={`แก้ช่วงเวลา ${where}`}
        >
          <FaPen className="h-3 w-3" />
        </button>
      )}
    </div>
  )
}

function WindowEditor({
  draft,
  busy,
  onDraft,
  onSave,
  onApplyAll,
  onCancel,
}: {
  draft: Draft
  busy: boolean
  onDraft: (patch: Partial<Draft>) => void
  onSave: () => void
  onApplyAll: () => void
  onCancel: () => void
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <input
        type="datetime-local"
        aria-label="เวลาเปิด"
        value={draft.opensAt}
        onChange={(e) => onDraft({ opensAt: e.target.value })}
        className={input}
      />
      <span className="text-xs text-slate-400">–</span>
      <input
        type="datetime-local"
        aria-label="เวลาปิด"
        value={draft.closesAt}
        onChange={(e) => onDraft({ closesAt: e.target.value })}
        className={input}
      />
      <button onClick={onSave} disabled={busy} className={button}>
        บันทึก
      </button>
      <button onClick={onApplyAll} disabled={busy} className={button}>
        ใช้กับทุกกลุ่ม
      </button>
      <button onClick={onCancel} disabled={busy} className="px-1 text-xs text-slate-500 hover:text-slate-700">
        ยกเลิก
      </button>
    </div>
  )
}
