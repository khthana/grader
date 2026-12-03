"use client"

import type { ReactNode } from "react"
import { FaPen } from "react-icons/fa"
import { timeDraftsValid } from "@/lib/time/input"
import type { WindowSummary } from "@/lib/windows/summary"
import { DateTimeField } from "./DateTimeField"

// The summary line and the in-place editor every schedule card shares (#190–#192):
// Pre/Post-test Round Windows, Quiz Sitting Windows, Lab Windows.

export const windowButton =
  "rounded-md border border-gray-300 px-2 py-0.5 text-xs text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
const timeInput = "rounded-md border border-gray-300 px-1.5 py-0.5 text-xs text-slate-700"

/** One window, summarised: badge, times, a quick open / close, ✎ and anything the card adds at the end. */
export function WindowLine({
  badge,
  summary,
  where,
  canManage,
  busy,
  onEdit,
  onOpenNow,
  onCloseNow,
  children,
}: {
  badge: ReactNode
  summary: Pick<WindowSummary, "range" | "quickAction">
  /** Which window this is (Group, round) — for the buttons' labels. */
  where: string
  canManage: boolean
  busy: boolean
  onEdit: () => void
  onOpenNow: () => void
  onCloseNow: () => void
  children?: ReactNode
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      {badge}
      <span className="whitespace-nowrap text-xs text-slate-600">{summary.range}</span>
      {summary.quickAction === "open-now" && (
        <button
          onClick={onOpenNow}
          disabled={busy}
          className={windowButton}
          title="เปิดตอนนี้"
          aria-label={`เปิดตอนนี้ ${where}`}
        >
          เปิด
        </button>
      )}
      {summary.quickAction === "close-now" && (
        <button
          onClick={onCloseNow}
          disabled={busy}
          className={windowButton}
          title="ปิดตอนนี้"
          aria-label={`ปิดตอนนี้ ${where}`}
        >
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
      {children}
    </div>
  )
}

/** The times of one window, in order, as date + 24-hour time fields (#202), with save / [apply to all] / cancel. */
export function WindowEditor<K extends string>({
  fields,
  draft,
  busy,
  onDraft,
  onSave,
  onApplyAll,
  onCancel,
}: {
  fields: readonly { key: K; label: string }[]
  draft: Record<K, string>
  busy: boolean
  onDraft: (patch: Partial<Record<K, string>>) => void
  onSave: () => void
  onApplyAll?: () => void
  onCancel: () => void
}) {
  const blocked = busy || !timeDraftsValid(fields.map(({ key }) => draft[key]))
  return (
    <div className="flex flex-wrap items-start gap-1.5">
      {fields.map(({ key, label }, i) => (
        <span key={key} className="flex items-start gap-1.5">
          {i > 0 && <span className="py-0.5 text-xs text-slate-400">–</span>}
          <DateTimeField
            label={label}
            value={draft[key]}
            onChange={(v) => onDraft({ [key]: v } as Partial<Record<K, string>>)}
            inputClass={timeInput}
          />
        </span>
      ))}
      <button onClick={onSave} disabled={blocked} className={windowButton}>
        บันทึก
      </button>
      {onApplyAll && (
        <button onClick={onApplyAll} disabled={blocked} className={windowButton}>
          ใช้กับทุกกลุ่ม
        </button>
      )}
      <button onClick={onCancel} disabled={busy} className="px-1 text-xs text-slate-500 hover:text-slate-700">
        ยกเลิก
      </button>
    </div>
  )
}
