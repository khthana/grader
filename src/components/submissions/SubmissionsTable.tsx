"use client"

import { useEffect, useState } from "react"
import { FaCheck, FaClock } from "react-icons/fa"
import type { SubmissionListItem } from "@/lib/submissions/repository"
import { fullName } from "@/lib/users/name"
import { countedByStudent } from "@/lib/submissions/counted"

function formatDate(iso: string) {
  return new Date(iso).toLocaleString("th-TH", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
}

interface OverrideDialogProps {
  submission: SubmissionListItem
  onClose: () => void
  onSave: (score: number | null) => void
}

function OverrideDialog({ submission, onClose, onSave }: OverrideDialogProps) {
  const [value, setValue] = useState(
    submission.manualScore != null ? String(submission.manualScore) : String(submission.pointsEarned ?? "")
  )
  const [saving, setSaving] = useState(false)

  async function handleSave() {
    setSaving(true)
    const parsed = value.trim() === "" ? null : Number(value)
    await onSave(parsed)
    setSaving(false)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 font-thai">
      <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl">
        <h2 className="mb-4 text-base font-semibold text-slate-800">
          ปรับคะแนน — {fullName({ title: submission.studentTitle, name: submission.studentName })}
        </h2>
        <p className="mb-2 text-xs text-slate-500">
          คะแนนอัตโนมัติ: {submission.pointsEarned ?? "–"}/{submission.pointsMax ?? "–"}
        </p>
        <label className="mb-1 block text-sm font-medium text-slate-700">คะแนนที่ปรับเอง</label>
        <input
          type="number"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          min={0}
          max={submission.pointsMax ?? undefined}
          className="input-base mb-4 w-full"
          placeholder="ปล่อยว่างเพื่อใช้คะแนนอัตโนมัติ"
        />
        <div className="flex justify-end gap-2">
          <button
            onClick={onClose}
            className="rounded-lg border border-gray-300 px-4 py-2 text-sm text-slate-600 hover:bg-slate-50"
          >
            ยกเลิก
          </button>
          <button
            onClick={handleSave}
            disabled={saving}
            className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary-hover disabled:opacity-50"
          >
            {saving ? "กำลังบันทึก..." : "บันทึก"}
          </button>
        </div>
      </div>
    </div>
  )
}

interface SubmissionsTableProps {
  courseSlug: string
  problemId: number
  pointsMax: number
}

export function SubmissionsTable({ courseSlug, problemId, pointsMax }: SubmissionsTableProps) {
  const [submissions, setSubmissions] = useState<SubmissionListItem[]>([])
  const [loading, setLoading] = useState(true)
  const [overrideTarget, setOverrideTarget] = useState<SubmissionListItem | null>(null)

  // Manual refresh (after a score override) — shows the spinner via setLoading(true).
  async function load() {
    setLoading(true)
    const res = await fetch(`/api/courses/${courseSlug}/problems/${problemId}/submissions`)
    if (res.ok) {
      const data = await res.json()
      setSubmissions(data.submissions ?? [])
    }
    setLoading(false)
  }

  // Initial load: `loading` starts true, so all setters live in the async
  // continuation (avoids synchronous setState in the effect).
  useEffect(() => {
    let active = true
    fetch(`/api/courses/${courseSlug}/problems/${problemId}/submissions`)
      .then((r) => (r.ok ? r.json() : { submissions: [] }))
      .then((data) => {
        if (!active) return
        setSubmissions(data.submissions ?? [])
        setLoading(false)
      })
      .catch(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [courseSlug, problemId])

  // Every Submission is listed; only each Student's Counted Submission is scored (#223).
  const countedIds = new Set(countedByStudent(submissions).map((r) => r.counted.id))

  async function handleOverrideSave(score: number | null) {
    if (!overrideTarget) return
    await fetch(`/api/courses/${courseSlug}/problems/${problemId}/submissions/${overrideTarget.id}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ manualScore: score }),
    })
    setOverrideTarget(null)
    await load()
  }

  return (
    <div className="overflow-hidden rounded-xl border border-gray-200 bg-white font-thai">
      <div className="border-b border-gray-100 px-5 py-3">
        <span className="text-sm font-medium text-slate-600">
          ผลการส่งงานทั้งหมด ({submissions.length} รายการ)
        </span>
      </div>

      {loading ? (
        <div className="px-5 py-10 text-center text-sm text-slate-400">กำลังโหลด...</div>
      ) : submissions.length === 0 ? (
        <div className="px-5 py-10 text-center text-sm text-slate-400">ยังไม่มีการส่งงาน</div>
      ) : (
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-400">
            <tr>
              <th className="px-5 py-3 text-left">รหัสนักศึกษา</th>
              <th className="px-5 py-3 text-left">ชื่อ</th>
              <th className="px-5 py-3 text-left">เวลาส่ง</th>
              <th className="px-5 py-3 text-center">สถานะ</th>
              <th className="px-5 py-3 text-right">คะแนน ({pointsMax})</th>
              <th className="px-5 py-3 text-center">ตรวจแล้ว</th>
              <th className="px-5 py-3" />
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {submissions.map((s) => (
              <tr key={s.id} className="hover:bg-slate-50">
                <td className="px-5 py-3 font-mono text-xs text-slate-500">
                  {s.studentIdCode ?? "–"}
                </td>
                <td className="px-5 py-3 text-slate-700">{fullName({ title: s.studentTitle, name: s.studentName })}</td>
                <td className="px-5 py-3 text-slate-500">{formatDate(s.submittedAt)}</td>
                <td className="px-5 py-3 text-center">
                  {s.isLate ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-yellow-100 px-2 py-0.5 text-xs font-medium text-yellow-700">
                      <FaClock className="h-2.5 w-2.5" /> ส่งช้า
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-700">
                      <FaCheck className="h-2.5 w-2.5" /> ตรงเวลา
                    </span>
                  )}
                </td>
                <td className="px-5 py-3 text-right font-medium">
                  {s.manualScore != null ? (
                    <span className="text-blue-600">{s.manualScore}</span>
                  ) : (
                    <span className="text-slate-700">{s.pointsEarned ?? "–"}</span>
                  )}
                  {s.manualScore != null && (
                    <span className="ml-1 text-xs text-slate-400">(ปรับ)</span>
                  )}
                </td>
                <td className="px-5 py-3 text-center">
                  {s.reviewedAt ? (
                    <span className="text-xs text-green-600">✓</span>
                  ) : (
                    <span className="text-xs text-slate-300">–</span>
                  )}
                </td>
                <td className="px-5 py-3 text-right">
                  {countedIds.has(s.id) ? (
                    <button
                      onClick={() => setOverrideTarget(s)}
                      className="rounded px-2 py-1 text-xs text-slate-400 hover:bg-blue-50 hover:text-secondary"
                    >
                      ปรับคะแนน
                    </button>
                  ) : (
                    <span className="px-2 py-1 text-xs text-slate-300" title="ให้คะแนนได้ที่การส่งล่าสุดของนักศึกษาคนนี้">
                      ไม่นับคะแนน
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {overrideTarget && (
        <OverrideDialog
          submission={overrideTarget}
          onClose={() => setOverrideTarget(null)}
          onSave={handleOverrideSave}
        />
      )}
    </div>
  )
}
