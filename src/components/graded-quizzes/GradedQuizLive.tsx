"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { FaDesktop, FaLockOpen } from "react-icons/fa"
import { useToast } from "@/components/shell/ToastProvider"
import { RoundStateBadge } from "@/components/quizzes/RoundStateBadge"
import { ATTEMPT_EVENT_KINDS, ATTEMPT_EVENT_LABELS } from "@/lib/graded-quizzes/events"
import type { LiveLockout, SittingLive } from "@/lib/graded-quizzes/live"
import { fullName } from "@/lib/users/name"

/** How often the live view and the projector ask the server again. */
export const LIVE_POLL_MS = 5000

/** Poll `…/live` every LIVE_POLL_MS; `refresh` asks at once (after an unlock). */
export function useSittingLive(courseSlug: string, gradedQuizId: number) {
  const api = `/api/courses/${courseSlug}/graded-quizzes/${gradedQuizId}/live`
  const [live, setLive] = useState<SittingLive | null>(null)
  const fetchLive = useCallback(
    (): Promise<SittingLive | null> =>
      fetch(api, { cache: "no-store" })
        .then((res) => (res.ok ? res.json() : null))
        .catch(() => null),
    [api]
  )
  const refresh = useCallback(() => fetchLive().then((body) => body && setLive(body)), [fetchLive])
  useEffect(() => {
    let cancelled = false
    const load = () =>
      fetchLive().then((body) => {
        if (!cancelled && body) setLive(body)
      })
    void load()
    const t = setInterval(load, LIVE_POLL_MS)
    return () => {
      cancelled = true
      clearInterval(t)
    }
  }, [fetchLive])
  return { live, refresh }
}

/** Staff: live counts per Group, a projector link per Group and the Students locked out by wrong codes (#137). */
export function GradedQuizLive({
  courseSlug,
  coursePath,
  gradedQuizId,
  canManage,
}: {
  courseSlug: string
  coursePath: string
  gradedQuizId: number
  canManage: boolean
}) {
  const { notify } = useToast()
  const { live, refresh } = useSittingLive(courseSlug, gradedQuizId)
  const [busy, setBusy] = useState(false)

  async function unlock(l: LiveLockout) {
    setBusy(true)
    const res = await fetch(`/api/courses/${courseSlug}/graded-quizzes/${gradedQuizId}/lockouts/${l.userId}/clear`, {
      method: "POST",
    })
    setBusy(false)
    if (!res.ok) notify("error", "ปลดล็อกไม่สำเร็จ")
    else notify("success", `ปลดล็อก ${fullName(l)} แล้ว`)
    void refresh()
  }

  if (!live) return <p className="text-sm text-slate-400">กำลังโหลด...</p>
  const projector = `${coursePath}/graded-quizzes/${gradedQuizId}/projector`

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-medium text-slate-600">ติดตามการทำ (อัปเดตอัตโนมัติ)</h2>
        <span className="text-xs text-slate-400">อัปเดตทุก {LIVE_POLL_MS / 1000} วินาที</span>
      </div>

      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[560px] text-sm">
          <thead>
            <tr className="border-b border-gray-200 text-left text-slate-500">
              <th className="py-2 pr-3 font-medium">กลุ่ม</th>
              <th className="px-3 py-2 font-medium">สถานะ</th>
              <th className="px-3 py-2 text-right font-medium">เริ่มแล้ว</th>
              <th className="px-3 py-2 text-right font-medium">กำลังทำ</th>
              <th className="px-3 py-2 text-right font-medium">ส่งแล้ว</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {live.groups.map((g) => (
              <tr key={g.groupKey} className="border-b border-gray-100 last:border-0">
                <td className="py-2 pr-3 font-medium text-slate-700">{g.label}</td>
                <td className="px-3 py-2">
                  <RoundStateBadge state={g.state} />
                </td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {g.started}/{g.enrolled}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">{g.inProgress}</td>
                <td className="px-3 py-2 text-right tabular-nums">{g.submitted}</td>
                <td className="px-3 py-2 text-right">
                  {g.state !== "closed" && g.accessCode && (
                    <Link
                      href={`${projector}?group=${encodeURIComponent(g.groupKey)}`}
                      className="inline-flex items-center gap-1.5 text-xs text-secondary hover:underline"
                    >
                      <FaDesktop className="h-3 w-3" />
                      หน้าฉายรหัส
                    </Link>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h3 className="mt-5 text-sm font-medium text-slate-600">ถูกล็อกเพราะกรอกรหัสผิด</h3>
      {live.lockouts.length === 0 ? (
        <p className="mt-1 text-sm text-slate-400">ไม่มี</p>
      ) : (
        <ul className="mt-2 flex flex-col divide-y divide-gray-100">
          {live.lockouts.map((l) => (
            <li key={l.userId} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <span className="text-slate-700">
                {l.idCode && <span className="mr-2 font-mono text-slate-500">{l.idCode}</span>}
                {fullName(l)} <span className="text-xs text-slate-400">· {l.groupLabel}</span>
              </span>
              {canManage && (
                <button
                  disabled={busy}
                  onClick={() => unlock(l)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-gray-300 px-2 py-1 text-xs text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
                >
                  <FaLockOpen className="h-3 w-3" />
                  ปลดล็อก
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      <h3 className="mt-5 text-sm font-medium text-slate-600">เหตุการณ์ระหว่างสอบ</h3>
      <p className="text-xs text-slate-400">ใช้ประกอบการพิจารณา ระบบไม่หักคะแนนเอง</p>
      {live.events.length === 0 ? (
        <p className="mt-1 text-sm text-slate-400">ไม่มี</p>
      ) : (
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <thead>
              <tr className="border-b border-gray-200 text-left text-slate-500">
                <th className="py-2 pr-3 font-medium">นักศึกษา</th>
                {ATTEMPT_EVENT_KINDS.map((k) => (
                  <th key={k} className="px-3 py-2 text-right font-medium">
                    {ATTEMPT_EVENT_LABELS[k]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {live.events.map((e) => (
                <tr key={e.userId} className="border-b border-gray-100 last:border-0">
                  <td className="py-2 pr-3 text-slate-700">
                    {e.idCode && <span className="mr-2 font-mono text-slate-500">{e.idCode}</span>}
                    {fullName(e)} <span className="text-xs text-slate-400">· {e.groupLabel}</span>
                  </td>
                  {ATTEMPT_EVENT_KINDS.map((k) => (
                    <td key={k} className={`px-3 py-2 text-right tabular-nums ${e.counts[k] ? "" : "text-slate-300"}`}>
                      {e.counts[k]}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
