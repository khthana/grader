"use client"

import { useCallback, useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { useToast } from "@/components/shell/ToastProvider"
import { RoundStateBadge } from "@/components/quizzes/RoundStateBadge"
import type { SittingWindowRow } from "@/lib/graded-quizzes/windows"
import { windowSummary } from "@/lib/windows/summary"
import { WindowEditor, WindowLine, windowButton as button } from "@/components/windows/WindowLine"
import { editedTimes } from "@/components/windows/edited-times"
import { toTimeDraft } from "@/lib/time/input"
import { formatTimes } from "@/lib/time/format"
import { closesInText, extendedMessage, openedMessage } from "@/lib/windows/countdown"
import { kindRules, type GradedQuizKind } from "@/lib/graded-quizzes/kind"
import { VERIFY_REPORT_ANCHOR } from "./GradedQuizVerifyReport"

type Draft = { opensAt: string; closesAt: string }
type WindowChange = { groupKey: string; opensAt?: string | null; closesAt?: string | null }
/** The one Group line being edited. */
type Editing = { groupKey: string; draft: Draft }

interface WindowsBody {
  groups: SittingWindowRow[]
  timeLimitMin: number
  fileTimeLimitMin: number
  timeLimitOverrideMin: number | null
  /** An open Sitting runs on a Version verified with another compiler / Valgrind (#181). */
  toolchainWarning: string | null
}

const TIME_FIELDS = [
  { key: "opensAt", label: "เวลาเปิด" },
  { key: "closesAt", label: "เวลาปิด" },
] as const

const TIME_KEYS = TIME_FIELDS.map((f) => f.key)

/** How often an open line's countdown ticks. */
const TICK_MS = 15_000

/**
 * Sitting Windows per Group (#136), compact (#191): one summary line per Group —
 * state, open – close, a quick open / close, the Access Code while not closed — and
 * ✎ edits that line in place, one at a time. Time per person stays at the top.
 */
export function GradedQuizWindows({
  courseSlug,
  gradedQuizId,
  kind,
  canManage,
}: {
  courseSlug: string
  gradedQuizId: number
  kind: GradedQuizKind
  canManage: boolean
}) {
  /** "+N นาที" on an open line — an Exit Ticket's, not a Quiz's (#204). */
  const extendMin = kindRules(kind).extendWindowMin
  const router = useRouter()
  const { notify } = useToast()
  const [data, setData] = useState<WindowsBody | null>(null)
  const [editing, setEditing] = useState<Editing | null>(null)
  const [limitDraft, setLimitDraft] = useState("")
  const [busy, setBusy] = useState(false)
  /** The last opening refused on a Version not verified — its number, for the link to its report (#196). */
  const [refusedVersion, setRefusedVersion] = useState<number | null>(null)
  const api = `/api/courses/${courseSlug}/graded-quizzes/${gradedQuizId}/windows`

  /** The clock the open lines count down against (#203). */
  const [now, setNow] = useState(() => new Date())

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), TICK_MS)
    return () => clearInterval(timer)
  }, [])

  const apply = useCallback((body: WindowsBody) => {
    setData(body)
    setNow(new Date()) // a just-opened window counts down from now, not from the last tick
    setLimitDraft(String(body.timeLimitMin))
  }, [])

  /** An open line whose close the clock has passed: read the windows again so it shows closed (#203). */
  const closeReached = data?.groups.some((g) => g.state === "open" && g.closesAt !== null && new Date(g.closesAt) <= now) ?? false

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
  }, [api, apply, closeReached])

  /** `success` is the toast — or made from the saved body, to name what the server set. */
  async function save(
    payload: { windows?: WindowChange[]; timeLimitMin?: number | null; extend?: { groupKey: string } },
    success: string | ((body: WindowsBody) => string)
  ) {
    setBusy(true)
    const res = await fetch(api, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    })
    setBusy(false)
    const body = await res.json().catch(() => ({}))
    if (!res.ok) {
      setRefusedVersion(typeof body.versionNo === "number" ? body.versionNo : null)
      return notify("error", body.error ?? "บันทึกไม่สำเร็จ")
    }
    setRefusedVersion(null)
    apply(body)
    setEditing(null)
    notify("success", typeof success === "string" ? success : success(body))
    if (body.warning) notify("warning", body.warning) // opened on another Verifier image, or with it down (#179)
    router.refresh()
  }

  if (!data) return <p className="text-sm text-slate-400">กำลังโหลดเวลาเปิด–ปิด...</p>

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4">
      {data.toolchainWarning && (
        <p className="mb-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {data.toolchainWarning}
        </p>
      )}
      {refusedVersion !== null && (
        <p className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          <a href={`#${VERIFY_REPORT_ANCHOR}`} className="font-medium underline">
            ดูรายงาน verify ของ Version {refusedVersion}
          </a>
        </p>
      )}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-sm font-medium text-slate-600">เวลาเปิด–ปิดให้ทำ (แต่ละกลุ่ม)</h2>
          <p className="mt-0.5 text-xs text-slate-400">
            กด &quot;เปิด&quot; แล้วระบบสุ่มรหัสเข้า 4 หลักใหม่ทุกครั้ง ให้นักศึกษาใช้รหัสนี้เริ่มทำ · ถึงเวลาปิด คนที่ยังทำอยู่ในกลุ่มนั้นจะถูกส่งอัตโนมัติ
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

      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[560px] text-sm">
          <tbody>
            {data.groups.map((g) => (
              <tr key={g.groupKey} className="border-b border-gray-100 last:border-0">
                <td className="w-px whitespace-nowrap py-1.5 pr-3 font-medium text-slate-700">{g.label}</td>
                <td className="py-1.5">
                  {editing?.groupKey === g.groupKey ? (
                    <WindowEditor
                      fields={TIME_FIELDS}
                      draft={editing.draft}
                      busy={busy}
                      onDraft={(patch) => setEditing({ ...editing, draft: { ...editing.draft, ...patch } })}
                      onSave={() =>
                        save(
                          { windows: [{ groupKey: g.groupKey, ...editedTimes(g, editing.draft, TIME_KEYS) }] },
                          `บันทึกเวลา ${g.label} แล้ว`
                        )
                      }
                      onApplyAll={() =>
                        save(
                          { windows: data.groups.map((r) => ({ groupKey: r.groupKey, ...editedTimes(r, editing.draft, TIME_KEYS) })) },
                          "ใช้ช่วงเวลานี้กับทุกกลุ่มแล้ว"
                        )
                      }
                      onCancel={() => setEditing(null)}
                    />
                  ) : (
                    <WindowLine
                      badge={<RoundStateBadge state={g.state} />}
                      summary={windowSummary(
                        { state: g.state, times: [g.opensAt, g.closesAt] },
                        canManage,
                        formatTimes,
                        { reopenClosed: true }
                      )}
                      where={g.label}
                      canManage={canManage}
                      // Another line is being edited: lock this one so that draft is kept.
                      busy={busy || editing !== null}
                      onEdit={() =>
                        setEditing({
                          groupKey: g.groupKey,
                          draft: { opensAt: toTimeDraft(g.opensAt), closesAt: toTimeDraft(g.closesAt) },
                        })
                      }
                      onOpenNow={() => {
                        const closePassed = g.closesAt !== null && new Date(g.closesAt) <= new Date()
                        save(
                          // Reopening after a close starts with no close time — set one later.
                          { windows: [{ groupKey: g.groupKey, opensAt: "now", ...(closePassed ? { closesAt: null } : {}) }] },
                          // The close the server set — an Exit Ticket's ten-minute default included (#203).
                          (body) => openedMessage(g.label, body.groups.find((r) => r.groupKey === g.groupKey)?.closesAt ?? null)
                        )
                      }}
                      onCloseNow={() =>
                        save({ windows: [{ groupKey: g.groupKey, closesAt: "now" }] }, `ปิดให้ทำ ${g.label} แล้ว`)
                      }
                    >
                      {g.state === "open" && (
                        <span className="whitespace-nowrap text-xs font-medium text-amber-700">{closesInText(g.closesAt, now)}</span>
                      )}
                      {canManage && extendMin !== null && g.state === "open" && g.closesAt && (
                        <button
                          onClick={() =>
                            save({ extend: { groupKey: g.groupKey } }, (body) =>
                              extendedMessage(g.label, extendMin, body.groups.find((r) => r.groupKey === g.groupKey)?.closesAt ?? g.closesAt!)
                            )
                          }
                          disabled={busy || editing !== null}
                          className={button}
                          aria-label={`ขยายเวลา ${g.label} ${extendMin} นาที`}
                        >
                          +{extendMin} นาที
                        </button>
                      )}
                      {g.accessCode && g.state !== "closed" && (
                        <span className="ml-auto whitespace-nowrap text-xs text-slate-500">
                          รหัสเข้าสอบ{" "}
                          <span className="font-mono text-lg font-semibold tracking-[0.3em] text-primary">
                            {g.accessCode}
                          </span>
                        </span>
                      )}
                    </WindowLine>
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

