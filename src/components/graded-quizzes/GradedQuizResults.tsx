"use client"

import { useCallback, useEffect, useState } from "react"
import { FaBullhorn, FaEyeSlash, FaSyncAlt } from "react-icons/fa"
import { ConfirmDialog } from "@/components/shell/ConfirmDialog"
import { useToast } from "@/components/shell/ToastProvider"
import type { ReleaseState } from "@/lib/graded-quizzes/release"
import type { QuizResults, ResultRow } from "@/lib/graded-quizzes/results"
import type { StudentResult } from "@/lib/graded-quizzes/student-view"
import { fullName } from "@/lib/users/name"
import Link from "next/link"
import { GradedQuizResult } from "./GradedQuizResult"

const STATUS_LABEL: Record<ResultRow["status"], string> = {
  "not-started": "ยังไม่ทำ",
  "in-progress": "กำลังทำ",
  submitted: "ส่งแล้ว",
}

const formatTime = (iso: string) => new Date(iso).toLocaleString("th-TH", { dateStyle: "medium", timeStyle: "short" })

/**
 * Staff: every Student's score per question — before Result Release too —
 * one Student's full result, and (managers) the release switch, which warns
 * but never blocks (#140).
 */
export function GradedQuizResults({
  courseSlug,
  gradedQuizId,
  canManage,
}: {
  courseSlug: string
  gradedQuizId: number
  canManage: boolean
}) {
  const api = `/api/courses/${courseSlug}/graded-quizzes/${gradedQuizId}`
  const { notify } = useToast()
  const [results, setResults] = useState<QuizResults | null>(null)
  const [release, setRelease] = useState<ReleaseState | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState<{ row: ResultRow; result: StudentResult | null } | null>(null)

  const fetchAll = useCallback(
    () =>
      Promise.all([
        fetch(`${api}/results`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
        fetch(`${api}/release`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
      ]).catch(() => [null, null] as const),
    [api]
  )
  const load = useCallback(
    (isCancelled: () => boolean = () => false) =>
      fetchAll().then(([r, s]) => {
        if (isCancelled()) return
        if (r) setResults(r)
        if (s) setRelease(s)
      }),
    [fetchAll]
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
    setRelease(await res.json())
    notify("success", released ? "ประกาศผลแล้ว — นักศึกษาเห็นคะแนนและเฉลย" : "ยกเลิกประกาศผลแล้ว")
  }

  async function show(row: ResultRow) {
    if (open?.row.userId === row.userId) return setOpen(null)
    setOpen({ row, result: null })
    const res = await fetch(`${api}/results/${row.userId}`, { cache: "no-store" })
    const body = await res.json().catch(() => ({}))
    if (res.ok) setOpen({ row, result: body.result })
    else {
      setOpen(null)
      notify("error", body.error ?? "เปิดผลไม่สำเร็จ")
    }
  }

  if (!results || !release) return <p className="text-sm text-slate-400">กำลังโหลดคะแนน...</p>
  const released = release.releasedAt !== null

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-medium text-slate-600">คะแนน</h2>
          <p className="text-xs text-slate-400">
            {released
              ? `ประกาศผลแล้วเมื่อ ${formatTime(release.releasedAt!)} — นักศึกษาเห็นคะแนนและเฉลย`
              : "ยังไม่ประกาศผล — นักศึกษาเห็นเพียง “ส่งแล้ว”"}
          </p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => void load()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-slate-600 transition hover:bg-slate-50"
          >
            <FaSyncAlt className="h-3 w-3" />
            รีเฟรช
          </button>
          {canManage &&
            (released ? (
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
            ))}
        </div>
      </div>

      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className="border-b border-gray-200 text-left text-slate-500">
              <th className="py-2 pr-3 font-medium">นักศึกษา</th>
              <th className="px-3 py-2 font-medium">สถานะ</th>
              {results.questions.map((q) => (
                <th key={q.id} className="px-2 py-2 text-right font-medium" title={q.id}>
                  {q.no}
                  <span className="block text-[10px] font-normal text-slate-400">{q.notScored ? "ไม่คิดคะแนน" : `/${q.max}`}</span>
                </th>
              ))}
              <th className="px-3 py-2 text-right font-medium">รวม</th>
            </tr>
          </thead>
          <tbody>
            {results.rows.map((r) => (
              <tr
                key={r.userId}
                onClick={() => r.earned !== null && void show(r)}
                className={`border-b border-gray-100 last:border-0 ${r.earned !== null ? "cursor-pointer hover:bg-slate-50" : ""} ${
                  open?.row.userId === r.userId ? "bg-slate-50" : ""
                }`}
              >
                <td className="py-2 pr-3 text-slate-700">
                  {r.idCode && <span className="mr-2 font-mono text-slate-500">{r.idCode}</span>}
                  {fullName(r)} <span className="text-xs text-slate-400">· {r.groupLabel}</span>
                  <Link
                    href={`/courses/${courseSlug}/graded-quizzes/${gradedQuizId}/students/${r.userId}`}
                    onClick={(e) => e.stopPropagation()}
                    className="ml-2 text-xs text-secondary hover:underline"
                  >
                    รายละเอียด
                  </Link>
                </td>
                <td className="px-3 py-2 text-slate-600">
                  {STATUS_LABEL[r.status]}
                  {r.submitReason === "timeout" && <span className="ml-1 text-xs text-slate-400">(หมดเวลา)</span>}
                </td>
                {results.questions.map((q) => {
                  const p = r.scores[q.id]
                  return (
                    <td key={q.id} className="px-2 py-2 text-right tabular-nums">
                      {p === undefined || q.notScored ? (
                        <span className="text-slate-300">–</span>
                      ) : p === null ? (
                        <span className="text-amber-700">รอ</span>
                      ) : (
                        p
                      )}
                    </td>
                  )
                })}
                <td className="px-3 py-2 text-right font-medium tabular-nums">
                  {r.earned === null ? <span className="text-slate-300">–</span> : r.earned}
                  {r.pending > 0 && <span className="ml-1 text-xs text-amber-700">+รอ {r.pending}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {results.rows.some((r) => r.earned !== null) && (
        <p className="mt-2 text-xs text-slate-400">
          คลิกแถวเพื่อดูคำตอบและผลรายข้อของนักศึกษาคนนั้น · “รายละเอียด” = ทุก attempt, เหตุการณ์, ต่อเวลา / ยกเลิก / สอบย้อนหลัง
        </p>
      )}

      {open && (
        <div className="mt-4 rounded-xl bg-slate-50 p-4">
          <p className="mb-3 text-sm font-medium text-slate-700">
            {open.row.idCode && <span className="mr-2 font-mono text-slate-500">{open.row.idCode}</span>}
            {fullName(open.row)}
          </p>
          {open.result ? <GradedQuizResult result={open.result} /> : <p className="text-sm text-slate-400">กำลังโหลด...</p>}
        </div>
      )}

      {confirming && (
        <ConfirmDialog
          title="ประกาศผล"
          message={[
            "นักศึกษาทุกคนจะเห็นคะแนน คำตอบของตน และเฉลยทันที",
            ...(release.warnings.length > 0 ? ["", "โปรดตรวจสอบ:", ...release.warnings.map((w) => `• ${w}`)] : []),
          ].join("\n")}
          confirmLabel="ประกาศผล"
          onConfirm={() => void setReleased(true)}
          onCancel={() => setConfirming(false)}
          busy={busy}
        />
      )}
    </div>
  )
}
