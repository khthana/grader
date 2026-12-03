"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { FaPlus, FaTrash } from "react-icons/fa"
import { ConfirmDialog } from "@/components/shell/ConfirmDialog"
import { useToast } from "@/components/shell/ToastProvider"
import { ToolchainBadge, VerifyStatusBadge } from "./VerifyStatusBadge"
import type { GradedQuizRecord } from "@/lib/graded-quizzes/repository"
import type { ToolchainState } from "@/lib/graded-quizzes/toolchain"
import { kindRules, type GradedQuizKind } from "@/lib/graded-quizzes/kind"

type ListedQuiz = GradedQuizRecord & { toolchainState?: ToolchainState }

/** The staff list of one kind: the Quiz tab or the Exit Ticket tab (#194). */
export function GradedQuizzesTable({
  courseSlug,
  coursePath,
  canManage,
  kind,
}: {
  courseSlug: string
  coursePath: string
  canManage: boolean
  kind: GradedQuizKind
}) {
  const { label, listHeading, countsTowardGrade } = kindRules(kind)
  const { notify } = useToast()
  const [quizzes, setQuizzes] = useState<ListedQuiz[]>([])
  const [loading, setLoading] = useState(true)
  const [deleteTarget, setDeleteTarget] = useState<GradedQuizRecord | null>(null)
  const [deleting, setDeleting] = useState(false)

  const load = useCallback(() => {
    return fetch(`/api/courses/${courseSlug}/graded-quizzes`)
      .then((r) => r.json())
      .then(({ gradedQuizzes }: { gradedQuizzes?: ListedQuiz[] }) =>
        setQuizzes((gradedQuizzes ?? []).filter((q) => q.kind === kind))
      )
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [courseSlug, kind])

  useEffect(() => {
    load()
  }, [load])

  async function handleDelete() {
    if (!deleteTarget) return
    setDeleting(true)
    const res = await fetch(`/api/courses/${courseSlug}/graded-quizzes/${deleteTarget.id}`, { method: "DELETE" })
    setDeleting(false)
    setDeleteTarget(null)
    if (res.ok) {
      notify("success", `ลบ ${label} "${deleteTarget.title}" เรียบร้อยแล้ว`)
      load()
    } else {
      notify("error", `ลบ ${label} ไม่สำเร็จ`)
    }
  }

  return (
    <div className="overflow-hidden rounded-xl border border-gray-200 bg-white font-thai">
      <div className="flex items-center justify-between border-b border-gray-100 px-5 py-3">
        <span className="text-sm font-medium text-slate-600">
          {listHeading}
        </span>
        {canManage && (
          <Link
            href={`${coursePath}/graded-quizzes/new`}
            className="inline-flex items-center gap-2 rounded-lg bg-primary px-3 py-1.5 text-sm text-white transition hover:bg-primary-hover"
          >
            <FaPlus className="h-3 w-3" />
            นำเข้า {label}
          </Link>
        )}
      </div>

      {loading ? (
        <div className="px-5 py-10 text-center text-sm text-slate-400">กำลังโหลด...</div>
      ) : quizzes.length === 0 ? (
        <div className="px-5 py-10 text-center text-sm text-slate-400">ยังไม่มี {label}</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-400">
              <tr>
                <th className="px-5 py-3 text-left">ชื่อ {label}</th>
                <th className="px-5 py-3 text-left">สัปดาห์</th>
                <th className="px-5 py-3 text-right">เวลา</th>
                {countsTowardGrade && <th className="px-5 py-3 text-right">คะแนนเต็ม</th>}
                <th className="px-5 py-3 text-left">Version</th>
                {canManage && <th className="px-5 py-3" />}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {quizzes.map((q) => (
                <tr key={q.id} className="hover:bg-slate-50">
                  <td className="px-5 py-4">
                    <Link
                      href={`${coursePath}/graded-quizzes/${q.id}`}
                      className="font-medium text-slate-700 hover:text-secondary"
                    >
                      {q.title}
                    </Link>
                  </td>
                  <td className="px-5 py-4 text-slate-500">{q.weekNo ?? "–"}</td>
                  <td className="whitespace-nowrap px-5 py-4 text-right text-slate-500">{q.timeLimitMin} นาที</td>
                  {countsTowardGrade && <td className="px-5 py-4 text-right font-medium text-slate-700">{q.maxScore}</td>}
                  <td className="whitespace-nowrap px-5 py-4 text-slate-500">
                    {q.versionNo} <VerifyStatusBadge status={q.verifyStatus} /> <ToolchainBadge state={q.toolchainState} />
                  </td>
                  {canManage && (
                    <td className="px-5 py-4 text-right">
                      <button
                        onClick={() => setDeleteTarget(q)}
                        className="rounded p-1.5 text-slate-400 transition hover:bg-red-50 hover:text-red-600"
                        title="ลบ"
                      >
                        <FaTrash className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {deleteTarget && (
        <ConfirmDialog
          title={`ลบ ${label}`}
          message={`ต้องการลบ ${label} "${deleteTarget.title}" ใช่หรือไม่? การกระทำนี้ไม่สามารถย้อนกลับได้`}
          confirmLabel={`ลบ ${label}`}
          onConfirm={handleDelete}
          onCancel={() => setDeleteTarget(null)}
          busy={deleting}
        />
      )}
    </div>
  )
}
