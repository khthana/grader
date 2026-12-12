"use client"

import { useCallback, useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { FaPlus, FaPen, FaTrash, FaEye, FaFileAlt } from "react-icons/fa"
import { WeekBar, type Week } from "./WeekBar"
import { ConfirmDialog } from "@/components/shell/ConfirmDialog"
import { useToast } from "@/components/shell/ToastProvider"
import { formatInstant } from "@/lib/time/format"
import { problemsListPath } from "@/lib/problems/list-path"

interface ProblemItem {
  id: number
  weekId: number
  weekNo: number
  problemNo: number
  title: string
  description: string
  pointsMax: number
  dueAt: string | null
  closeAt: string | null
  // Class-wide counts — only in the staff response (#77).
  submittedCount?: number
  pendingCount?: number
  enrolledCount?: number
}

export function ProblemsTable({
  courseSlug,
  coursePath,
  canManage,
  showStats,
  initialWeekNo,
}: {
  courseSlug: string
  coursePath: string
  canManage: boolean
  /** Teaching staff of this course: show the ส่งแล้ว / รอตรวจ columns. */
  showStats: boolean
  /** The Week to open on (`?week=`); else Week 1. */
  initialWeekNo?: number
}) {
  const router = useRouter()
  const { notify } = useToast()

  const [weeks, setWeeks] = useState<Week[]>([])
  const [activeWeekNo, setActiveWeekNo] = useState(initialWeekNo ?? 1)
  const [problems, setProblems] = useState<ProblemItem[]>([])
  const [loading, setLoading] = useState(true)
  const [deleteTarget, setDeleteTarget] = useState<ProblemItem | null>(null)
  const [deleting, setDeleting] = useState(false)

  // Load (or reload) weeks. Keeps the current selection if it still exists,
  // otherwise clamps to the last week (e.g. after removing the active one).
  const loadWeeks = useCallback(() => {
    return fetch(`/api/courses/${courseSlug}/weeks`)
      .then((r) => r.json())
      .then(({ weeks: w }: { weeks: Week[] }) => {
        setWeeks(w)
        setActiveWeekNo((prev) =>
          w.some((x) => x.weekNo === prev) ? prev : (w[w.length - 1]?.weekNo ?? 1)
        )
      })
      .catch(() => {})
  }, [courseSlug])

  useEffect(() => {
    loadWeeks()
  }, [loadWeeks])

  // Load problems when active week changes
  useEffect(() => {
    const week = weeks.find((w) => w.weekNo === activeWeekNo)
    if (!week) return
    // Re-runs on every week switch (not mount-only), so showing the spinner is
    // intentional — the synchronous set is wanted here.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true)
    fetch(`/api/courses/${courseSlug}/problems?week=${week.id}`)
      .then((r) => r.json())
      .then(({ problems: p }: { problems: ProblemItem[] }) => setProblems(p))
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [courseSlug, weeks, activeWeekNo])

  async function handleDelete() {
    if (!deleteTarget) return
    setDeleting(true)
    const res = await fetch(`/api/courses/${courseSlug}/problems/${deleteTarget.id}`, {
      method: "DELETE",
    })
    setDeleting(false)
    setDeleteTarget(null)
    if (res.ok) {
      notify("success", `ลบโจทย์ "${deleteTarget.title}" เรียบร้อยแล้ว`)
      router.refresh()
      const week = weeks.find((w) => w.weekNo === activeWeekNo)
      if (week) {
        const r = await fetch(`/api/courses/${courseSlug}/problems?week=${week.id}`)
        const data = await r.json()
        setProblems(data.problems ?? [])
      }
    } else {
      notify("error", "ลบโจทย์ไม่สำเร็จ")
    }
  }

  const activeWeek = weeks.find((w) => w.weekNo === activeWeekNo)

  return (
    <div className="flex flex-col gap-4 font-thai">
      {weeks.length > 0 && (
        <WeekBar
          weeks={weeks}
          activeWeekNo={activeWeekNo}
          courseSlug={courseSlug}
          canManage={canManage}
          onWeekChange={(weekNo) => {
            setActiveWeekNo(weekNo)
            // The URL keeps the Week, so coming back (after a save, or Back) lands on it.
            router.replace(problemsListPath(coursePath, weekNo), { scroll: false })
          }}
          onWeeksChanged={loadWeeks}
        />
      )}

      <div className="overflow-hidden rounded-xl border border-gray-200 bg-white">
        <div className="flex items-center justify-between border-b border-gray-100 px-5 py-3">
          <span className="text-sm font-medium text-slate-600">
            {activeWeek ? `${activeWeek.topic || `สัปดาห์ที่ ${activeWeek.weekNo}`}` : "โจทย์ทั้งหมด"}
          </span>
          {canManage && (
            <Link
              href={`${coursePath}/problems/new?weekId=${activeWeek?.id ?? ""}`}
              className="inline-flex items-center gap-2 rounded-lg bg-primary px-3 py-1.5 text-sm text-white transition hover:bg-primary-hover"
            >
              <FaPlus className="h-3 w-3" />
              สร้างโจทย์
            </Link>
          )}
        </div>

        {loading ? (
          <div className="px-5 py-10 text-center text-sm text-slate-400">กำลังโหลด...</div>
        ) : problems.length === 0 ? (
          <div className="px-5 py-10 text-center text-sm text-slate-400">
            ยังไม่มีโจทย์ในสัปดาห์นี้
            {canManage && (
              <span>
                {" "}—{" "}
                <Link
                  href={`${coursePath}/problems/new?weekId=${activeWeek?.id ?? ""}`}
                  className="text-secondary hover:underline"
                >
                  สร้างโจทย์แรก
                </Link>
              </span>
            )}
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-400">
              <tr>
                <th className="px-5 py-3 text-left">ลำดับ</th>
                <th className="px-5 py-3 text-left">ชื่อโจทย์</th>
                <th className="px-5 py-3 text-right">คะแนน</th>
                <th className="px-5 py-3 text-left">กำหนดส่ง</th>
                {showStats && (
                  <>
                    <th className="px-5 py-3 text-center">ส่งแล้ว</th>
                    <th className="px-5 py-3 text-center">รอตรวจ</th>
                  </>
                )}
                {(canManage || showStats) && <th className="px-5 py-3" />}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {problems.map((p, idx) => (
                <tr key={p.id} className="hover:bg-slate-50">
                  <td className="px-5 py-4 text-slate-400">{idx + 1}</td>
                  <td className="px-5 py-4">
                    <p className="font-medium text-slate-700">{p.title}</p>
                    {p.description && (
                      <p className="mt-0.5 line-clamp-1 text-xs text-slate-400">{p.description}</p>
                    )}
                  </td>
                  <td className="px-5 py-4 text-right font-medium text-slate-700">
                    {p.pointsMax}
                  </td>
                  <td className="px-5 py-4 text-slate-500">{p.dueAt ? formatInstant(p.dueAt) : "–"}</td>
                  {showStats && (
                    <>
                      <td className="px-5 py-4 text-center text-slate-600">
                        {p.submittedCount ?? 0}/{p.enrolledCount ?? 0}
                      </td>
                      <td className="px-5 py-4 text-center text-slate-600">
                        {(p.pendingCount ?? 0) > 0 ? (
                          <span className="rounded-full bg-yellow-100 px-2 py-0.5 text-xs font-medium text-yellow-700">
                            {p.pendingCount}
                          </span>
                        ) : (
                          <span className="text-slate-300">–</span>
                        )}
                      </td>
                    </>
                  )}
                  {(canManage || showStats) && (
                    <td className="px-5 py-4">
                      <div className="flex items-center justify-end gap-2">
                        {/* Any of the course's staff reviews submissions; only a manager edits. */}
                        <Link
                          href={`${coursePath}/problems/${p.weekNo}/${p.problemNo}/submissions`}
                          className="rounded p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"
                          title="ดูการส่งงาน"
                        >
                          <FaEye className="h-3.5 w-3.5" />
                        </Link>
                        {/* A TA opens the whole Problem read-only (#221), an I/O Problem's Test Cases editable (#228). */}
                        {!canManage && (
                          <Link
                            href={`${coursePath}/problems/${p.weekNo}/${p.problemNo}/edit`}
                            className="rounded p-1.5 text-slate-400 transition hover:bg-blue-50 hover:text-secondary"
                            title="ดูโจทย์ / แก้ test case"
                          >
                            <FaFileAlt className="h-3.5 w-3.5" />
                          </Link>
                        )}
                        {canManage && (
                          <>
                            <Link
                              href={`${coursePath}/problems/${p.weekNo}/${p.problemNo}/edit`}
                              className="rounded p-1.5 text-slate-400 transition hover:bg-blue-50 hover:text-secondary"
                              title="แก้ไข"
                            >
                              <FaPen className="h-3.5 w-3.5" />
                            </Link>
                            <button
                              onClick={() => setDeleteTarget(p)}
                              className="rounded p-1.5 text-slate-400 transition hover:bg-red-50 hover:text-red-600"
                              title="ลบ"
                            >
                              <FaTrash className="h-3.5 w-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {deleteTarget && (
        <ConfirmDialog
          title="ลบโจทย์"
          message={`ต้องการลบโจทย์ "${deleteTarget.title}" ใช่หรือไม่? การกระทำนี้ไม่สามารถย้อนกลับได้`}
          confirmLabel="ลบโจทย์"
          onConfirm={handleDelete}
          onCancel={() => setDeleteTarget(null)}
          busy={deleting}
        />
      )}
    </div>
  )
}
