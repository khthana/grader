"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { FaExpand, FaTimes } from "react-icons/fa"
import { useSittingLive } from "./GradedQuizLive"

/** The clock alone, in Bangkok time like every schedule (#201). */
const formatClock = (iso: string) =>
  new Date(iso).toLocaleTimeString("th-TH", { timeZone: "Asia/Bangkok", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })

/**
 * The projector page (#137): one Group's Access Code, huge, over the whole
 * screen, with live started / working / submitted counts. Covers the app
 * shell; "เต็มจอ" asks the browser for real full screen.
 */
export function GradedQuizProjector({
  courseSlug,
  gradedQuizId,
  title,
  groupKey,
  backPath,
}: {
  courseSlug: string
  gradedQuizId: number
  title: string
  /** null = the first Group whose window is open. */
  groupKey: string | null
  backPath: string
}) {
  const router = useRouter()
  const { live } = useSittingLive(courseSlug, gradedQuizId)
  const group =
    (groupKey === null
      ? live?.groups.find((g) => g.state === "open")
      : live?.groups.find((g) => g.groupKey === groupKey)) ??
    live?.groups[0] ??
    null

  return (
    <div className="fixed inset-0 z-[60] flex flex-col bg-white font-thai">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 px-6 py-3 print:hidden">
        <div className="flex items-center gap-3">
          <h1 className="text-lg font-semibold text-primary">{title}</h1>
          {live && (
            <select
              value={group?.groupKey ?? ""}
              onChange={(e) => router.replace(`?group=${encodeURIComponent(e.target.value)}`)}
              className="rounded-md border border-gray-300 px-2 py-1 text-sm text-slate-700"
            >
              {live.groups.map((g) => (
                <option key={g.groupKey} value={g.groupKey}>
                  {g.label}
                </option>
              ))}
            </select>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => void document.documentElement.requestFullscreen?.().catch(() => {})}
            className="inline-flex items-center gap-1.5 rounded-md border border-gray-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50"
          >
            <FaExpand className="h-3 w-3" />
            เต็มจอ
          </button>
          <Link
            href={backPath}
            className="inline-flex items-center gap-1.5 rounded-md border border-gray-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50"
          >
            <FaTimes className="h-3 w-3" />
            ปิด
          </Link>
        </div>
      </div>

      {!group ? (
        <p className="m-auto text-slate-400">กำลังโหลด...</p>
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-8 px-6">
          <p className="text-3xl font-medium text-slate-600">{group.label} · รหัสเข้าสอบ</p>
          {group.accessCode ? (
            <p className="font-mono text-[min(28vw,18rem)] font-bold leading-none tracking-[0.15em] text-primary">
              {group.accessCode}
            </p>
          ) : (
            <p className="text-5xl text-slate-400">{group.state === "closed" ? "ปิดแล้ว" : "ยังไม่เปิด"}</p>
          )}
          {group.state === "not-open" && group.opensAt && (
            <p className="text-2xl text-slate-500">เปิด {formatClock(group.opensAt)}</p>
          )}
          {group.state === "open" && group.closesAt && (
            <p className="text-2xl text-slate-500">ปิด {formatClock(group.closesAt)}</p>
          )}
          <div className="grid grid-cols-3 gap-6 text-center">
            <Count label="เริ่มแล้ว" value={`${group.started}/${group.enrolled}`} />
            <Count label="กำลังทำ" value={group.inProgress} />
            <Count label="ส่งแล้ว" value={group.submitted} />
          </div>
        </div>
      )}
    </div>
  )
}

function Count({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-xl border border-gray-200 px-8 py-4">
      <p className="text-5xl font-semibold tabular-nums text-slate-800">{value}</p>
      <p className="mt-1 text-lg text-slate-500">{label}</p>
    </div>
  )
}
