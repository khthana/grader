"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { FaUndoAlt } from "react-icons/fa"
import { ConfirmDialog } from "@/components/shell/ConfirmDialog"
import { useToast } from "@/components/shell/ToastProvider"
import { RELEASED_REFUSAL, type ResetSummary } from "@/lib/reset/confirm"

// The Reset (ล้างการทดสอบ) button and its confirm (#205), shared by the Graded
// Quiz, Pre/Post-test and Lab pages. It reads the reset route's summary first:
// released → refused with a toast; nobody's work → a plain confirm; else the
// names and the title typed (`lib/reset/confirm.ts` decides on the server too).

/** Names listed in the dialog before "และอีก N คน". */
const NAMES_SHOWN = 15

export function ResetButton({
  resetUrl,
  clears,
  keeps,
  onReset,
}: {
  /** The reset route: GET = summary, POST = reset. */
  resetUrl: string
  /** What else it clears, for the dialog ("เวลาเปิด–ปิดทุกกลุ่ม รหัสเข้า สอบย้อนหลัง"). */
  clears: string
  /** What stays ("เนื้อหาและ Version"). */
  keeps: string
  /** After a reset — panels that fetched their own data reload (a server refresh keeps client state). */
  onReset?: () => void
}) {
  const router = useRouter()
  const { notify } = useToast()
  const [summary, setSummary] = useState<ResetSummary | null>(null)
  const [busy, setBusy] = useState(false)

  async function open() {
    setBusy(true)
    const res = await fetch(resetUrl)
    setBusy(false)
    const body = await res.json().catch(() => ({}))
    if (!res.ok) return notify("error", body.error ?? "อ่านข้อมูลไม่สำเร็จ")
    if (body.released) return notify("error", RELEASED_REFUSAL)
    setSummary(body)
  }

  async function reset() {
    if (!summary) return
    setBusy(true)
    const res = await fetch(resetUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // The title only when the dialog made it be typed: someone who started since
      // the summary was read then gets the 409 (and their name) instead of a delete.
      body: JSON.stringify(summary.students.length > 0 ? { confirmTitle: summary.title } : {}),
    })
    setBusy(false)
    const body = await res.json().catch(() => ({}))
    if (!res.ok) {
      // Someone started since the summary was read: show the new names.
      if (res.status === 409 && Array.isArray(body.students) && !body.released) return setSummary(body)
      setSummary(null)
      return notify("error", body.error ?? "ล้างไม่สำเร็จ")
    }
    setSummary(null)
    notify("success", `ล้าง "${summary.title}" แล้ว — กลับเป็นเหมือนเพิ่งนำเข้า`)
    onReset?.()
    router.refresh()
  }

  const names = summary?.students ?? []
  const listed = names.slice(0, NAMES_SHOWN).map((n) => `• ${n}`)
  if (names.length > NAMES_SHOWN) listed.push(`และอีก ${names.length - NAMES_SHOWN} คน`)

  return (
    <>
      <button
        onClick={() => void open()}
        disabled={busy}
        className="inline-flex items-center gap-2 rounded-lg border border-red-200 px-3 py-1.5 text-sm text-red-600 transition hover:bg-red-50 disabled:opacity-50"
      >
        <FaUndoAlt className="h-3.5 w-3.5" />
        ล้างการทดสอบ
      </button>
      {summary && (
        <ConfirmDialog
          // A new summary (names changed) starts the typed title over.
          key={names.join("|")}
          title="ล้างการทดสอบ"
          message={[
            `กลับ "${summary.title}" ไปเป็นเหมือนเพิ่งนำเข้า: ล้าง${clears} — ${keeps} ยังอยู่`,
            names.length === 0
              ? "ยังไม่มีนักศึกษาทำ"
              : `งานของนักศึกษา ${names.length} คนต่อไปนี้จะถูกลบ (ไม่ใช่ยกเลิก) และย้อนกลับไม่ได้:\n${listed.join("\n")}`,
          ].join("\n\n")}
          confirmLabel="ล้างการทดสอบ"
          confirmText={names.length > 0 ? summary.title : undefined}
          onConfirm={() => void reset()}
          onCancel={() => setSummary(null)}
          busy={busy}
        />
      )}
    </>
  )
}
