"use client"

import { useCallback, useEffect, useState } from "react"
import { FaBullhorn, FaEyeSlash, FaFileCsv } from "react-icons/fa"
import { ConfirmDialog } from "@/components/shell/ConfirmDialog"
import { useToast } from "@/components/shell/ToastProvider"
import type { LabReleaseState } from "@/lib/labs/release"

const formatTime = (iso: string) => new Date(iso).toLocaleString("th-TH", { dateStyle: "medium", timeStyle: "short" })

/**
 * Manager: the Lab's Result Release switch (#163) — warns but never blocks —
 * and the results CSV.
 */
export function LabRelease({ courseSlug, labId }: { courseSlug: string; labId: number }) {
  const api = `/api/courses/${courseSlug}/labs/${labId}`
  const { notify } = useToast()
  const [state, setState] = useState<LabReleaseState | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)

  const load = useCallback(
    (isCancelled: () => boolean = () => false) =>
      fetch(`${api}/release`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((s: LabReleaseState | null) => {
          if (s && !isCancelled()) setState(s)
        })
        .catch(() => {}),
    [api]
  )
  useEffect(() => {
    let cancelled = false
    void load(() => cancelled)
    return () => {
      cancelled = true
    }
  }, [load])

  async function setReleased(released: boolean) {
    setBusy(true)
    const res = await fetch(`${api}/release`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ released }),
    })
    setBusy(false)
    setConfirming(false)
    if (!res.ok) return notify("error", released ? "ประกาศผลไม่สำเร็จ" : "ยกเลิกประกาศผลไม่สำเร็จ")
    setState(await res.json())
    notify("success", released ? "ประกาศผลแล้ว — นักศึกษาเห็นคะแนนที่ผู้สอนตรวจและคอมเมนต์" : "ยกเลิกประกาศผลแล้ว")
  }

  if (!state) return null
  const released = state.releasedAt !== null

  return (
    <section className="rounded-xl border border-gray-200 bg-white p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-medium text-slate-800">ประกาศผล</h2>
          <p className="text-xs text-slate-400">
            {released
              ? `ประกาศผลแล้วเมื่อ ${formatTime(state.releasedAt!)} — นักศึกษาเห็นคะแนนที่ผู้สอนตรวจ คอมเมนต์ และคะแนนในสมุดคะแนน`
              : "ยังไม่ประกาศผล — นักศึกษาเห็นคะแนนอัตโนมัติ ส่วนที่ผู้สอนตรวจขึ้นว่า “รอผู้สอนตรวจ”"}
          </p>
        </div>
        <div className="flex gap-2">
          <a
            href={`${api}/results.csv`}
            className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-slate-600 transition hover:bg-slate-50"
          >
            <FaFileCsv className="h-3.5 w-3.5" />
            ดาวน์โหลด CSV
          </a>
          {released ? (
            <button
              disabled={busy}
              onClick={() => setReleased(false)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
            >
              <FaEyeSlash className="h-3.5 w-3.5" />
              ยกเลิกประกาศผล
            </button>
          ) : (
            <button
              disabled={busy}
              onClick={() => void load().then(() => setConfirming(true))}
              className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-white transition hover:bg-primary-hover disabled:opacity-50"
            >
              <FaBullhorn className="h-3.5 w-3.5" />
              ประกาศผล
            </button>
          )}
        </div>
      </div>

      {confirming && (
        <ConfirmDialog
          title="ประกาศผล"
          message={[
            "นักศึกษาทุกคนจะเห็นคะแนนที่ผู้สอนตรวจ คอมเมนต์ และคะแนน Lab นี้ในสมุดคะแนนทันที",
            ...(state.warnings.length > 0 ? ["", "โปรดตรวจสอบ:", ...state.warnings.map((w) => `• ${w}`)] : []),
          ].join("\n")}
          confirmLabel="ประกาศผล"
          onConfirm={() => void setReleased(true)}
          onCancel={() => setConfirming(false)}
          busy={busy}
        />
      )}
    </section>
  )
}
