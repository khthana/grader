"use client"

import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { FaChartBar, FaClipboardCheck, FaFileImport, FaTrash } from "react-icons/fa"
import { ConfirmDialog } from "@/components/shell/ConfirmDialog"
import { ResetButton } from "@/components/reset/ResetButton"
import { useToast } from "@/components/shell/ToastProvider"
import { GradedQuizImportForm, type WeekOption } from "./GradedQuizImportForm"
import { GradedQuizPreview } from "./GradedQuizPreview"
import { GradedQuizLive } from "./GradedQuizLive"
import { GradedQuizResults } from "./GradedQuizResults"
import { GradedQuizWindows } from "./GradedQuizWindows"
import type { ToolchainState } from "@/lib/graded-quizzes/toolchain"
import { ToolchainBadge, VerifyStatusBadge } from "./VerifyStatusBadge"
import { GradedQuizVerifyReport } from "./GradedQuizVerifyReport"
import { shortQuestions } from "@/lib/graded-quizzes/grading-queue"
import { questionCount, timePerPerson, type GradedQuizDetail as GradedQuiz } from "@/lib/graded-quizzes/repository"

/** Staff page body: the current Version's summary, Week label, verify report, Sitting Windows, live view, scores + Result Release, re-import, delete and the preview. */
export function GradedQuizDetail({
  gradedQuiz: q,
  courseSlug,
  coursePath,
  weeks,
  canManage,
}: {
  gradedQuiz: GradedQuiz & { toolchainState?: ToolchainState }
  courseSlug: string
  coursePath: string
  weeks: WeekOption[]
  canManage: boolean
}) {
  const router = useRouter()
  const { notify } = useToast()
  const [reimporting, setReimporting] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [busy, setBusy] = useState(false)
  const [verifying, setVerifying] = useState(false)
  // Bumped by a Reset: the windows, live and results panels fetch on mount, so they remount.
  const [resets, setResets] = useState(0)
  const url = `/api/courses/${courseSlug}/graded-quizzes/${q.id}`
  const questions = questionCount(q.content)
  const hasShort = shortQuestions(q.content).length > 0

  async function setWeek(weekId: number | null) {
    setBusy(true)
    const res = await fetch(url, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ weekId }),
    })
    setBusy(false)
    if (res.ok) router.refresh()
    else notify("error", "บันทึกสัปดาห์ไม่สำเร็จ")
  }

  async function reverify() {
    setVerifying(true)
    const res = await fetch(`${url}/verify`, { method: "POST" })
    setVerifying(false)
    if (!res.ok) return notify("error", "verify ไม่สำเร็จ")
    notify("success", "verify ใหม่แล้ว — ดูผลด้านล่าง")
    router.refresh()
  }

  async function handleDelete() {
    setBusy(true)
    const res = await fetch(url, { method: "DELETE" })
    setBusy(false)
    setConfirmDelete(false)
    if (!res.ok) return notify("error", "ลบ Quiz ไม่สำเร็จ")
    notify("success", `ลบ Quiz "${q.title}" เรียบร้อยแล้ว`)
    router.push(`${coursePath}/graded-quizzes`)
    router.refresh()
  }

  return (
    <div className="flex flex-col gap-4 font-thai">
      <div className="rounded-xl border border-gray-200 bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-col gap-1 text-sm text-slate-600">
            <p>
              {questions} ข้อ · {q.maxScore} คะแนน · {timePerPerson(q)} นาทีต่อคน
            </p>
            <p className="flex items-center gap-2">
              Version {q.versionNo} <VerifyStatusBadge status={q.verifyStatus} /> <ToolchainBadge state={q.toolchainState} />
              <span className="font-mono text-xs text-slate-400">{q.content.key}</span>
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link
              href={`${coursePath}/graded-quizzes/${q.id}/report`}
              className="inline-flex items-center gap-2 rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-slate-600 transition hover:bg-slate-50"
            >
              <FaChartBar className="h-3.5 w-3.5" />
              รายงาน
            </Link>
            {hasShort && (
              <Link
                href={`${coursePath}/graded-quizzes/${q.id}/grading`}
                className="inline-flex items-center gap-2 rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-slate-600 transition hover:bg-slate-50"
              >
                <FaClipboardCheck className="h-3.5 w-3.5" />
                ตรวจข้อตอบสั้น
              </Link>
            )}
            {canManage && (
              <>
                <button
                  onClick={() => setReimporting((v) => !v)}
                  className="inline-flex items-center gap-2 rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-slate-600 transition hover:bg-slate-50"
                >
                  <FaFileImport className="h-3.5 w-3.5" />
                  นำเข้าไฟล์ใหม่
                </button>
                <ResetButton
                  resetUrl={`${url}/reset`}
                  clears="เวลาเปิด–ปิดทุกกลุ่ม รหัสเข้า สอบย้อนหลัง และการล็อกรหัส"
                  keeps="เนื้อหาและ Version"
                  onReset={() => setResets((n) => n + 1)}
                />
                <button
                  onClick={() => setConfirmDelete(true)}
                  className="inline-flex items-center gap-2 rounded-lg border border-red-200 px-3 py-1.5 text-sm text-red-600 transition hover:bg-red-50"
                >
                  <FaTrash className="h-3.5 w-3.5" />
                  ลบ
                </button>
              </>
            )}
          </div>
        </div>
        {q.description && <p className="mt-3 whitespace-pre-line text-sm text-slate-500">{q.description}</p>}
        <label className="mt-3 flex items-center gap-2 text-sm text-slate-600">
          สัปดาห์
          {canManage ? (
            <select
              value={q.weekId ?? ""}
              disabled={busy}
              onChange={(e) => setWeek(e.target.value ? Number(e.target.value) : null)}
              className="rounded-lg border border-gray-300 px-2 py-1"
            >
              <option value="">ไม่ระบุ</option>
              {weeks.map((w) => (
                <option key={w.id} value={w.id}>
                  สัปดาห์ที่ {w.weekNo}
                  {w.topic ? ` · ${w.topic}` : ""}
                </option>
              ))}
            </select>
          ) : (
            <span>{q.weekNo ? `สัปดาห์ที่ ${q.weekNo}` : "ไม่ระบุ"}</span>
          )}
        </label>
      </div>

      <GradedQuizVerifyReport
        status={q.verifyStatus}
        report={q.verifyReport}
        onReverify={canManage ? reverify : undefined}
        busy={verifying}
      />

      <GradedQuizWindows key={`w${resets}`} courseSlug={courseSlug} gradedQuizId={q.id} kind={q.kind} canManage={canManage} />

      <GradedQuizLive key={`l${resets}`} courseSlug={courseSlug} coursePath={coursePath} gradedQuizId={q.id} canManage={canManage} />

      <GradedQuizResults key={`r${resets}`} courseSlug={courseSlug} gradedQuizId={q.id} canManage={canManage} />

      {reimporting && (
        <GradedQuizImportForm
          courseSlug={courseSlug}
          coursePath={coursePath}
          weeks={weeks}
          mode="reimport"
          gradedQuizId={q.id}
          onSaved={() => {
            setReimporting(false)
            router.refresh()
          }}
        />
      )}

      {!reimporting && <GradedQuizPreview quiz={q.content} />}

      {confirmDelete && (
        <ConfirmDialog
          title="ลบ Quiz"
          message={`ต้องการลบ Quiz "${q.title}" ใช่หรือไม่? การกระทำนี้ไม่สามารถย้อนกลับได้`}
          confirmLabel="ลบ Quiz"
          onConfirm={handleDelete}
          onCancel={() => setConfirmDelete(false)}
          busy={busy}
        />
      )}
    </div>
  )
}
