"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { FaFileImport, FaEye } from "react-icons/fa"
import { GradedQuizPreview } from "./GradedQuizPreview"
import { GradedQuizVerifyReport } from "./GradedQuizVerifyReport"
import { useToast } from "@/components/shell/ToastProvider"
import type { RegradeReport } from "@/lib/graded-quizzes/grading-repository"
import type { GradedQuizContent, GradedQuizImportError } from "@/lib/graded-quizzes/import"
import type { VerifyReport } from "@/lib/graded-quizzes/verify"
import { kindRules, parseKind } from "@/lib/graded-quizzes/kind"
import type { MilestoneOption } from "@/lib/graded-quizzes/milestone"

export interface WeekOption {
  id: number
  weekNo: number
  topic: string
}

type Preview = { quiz: GradedQuizContent; notices: string[]; verification: VerifyReport }

/**
 * Paste or upload a format 2 file, check it against the course, verify its
 * programs (#141), preview it, then save. `create` makes a new Graded Quiz; `reimport` writes the next
 * Version of an existing one.
 */
export function GradedQuizImportForm({
  courseSlug,
  coursePath,
  weeks,
  mode,
  gradedQuizId,
  milestones = [],
  onSaved,
}: {
  courseSlug: string
  coursePath: string
  weeks: WeekOption[]
  mode: "create" | "reimport"
  gradedQuizId?: number
  /** The course's Project Milestones — a new Milestone Check must choose one (#219). */
  milestones?: MilestoneOption[]
  onSaved?: () => void
}) {
  const router = useRouter()
  const { notify } = useToast()
  const [raw, setRaw] = useState("")
  const [weekId, setWeekId] = useState<number | null>(null)
  const [milestoneLabId, setMilestoneLabId] = useState<number | null>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [errors, setErrors] = useState<GradedQuizImportError[]>([])
  const [busy, setBusy] = useState(false)

  const fail = (message: string) => [{ path: "", message }]

  function parseRaw(): unknown {
    try {
      return JSON.parse(raw)
    } catch {
      setPreview(null)
      setErrors(fail("JSON ไม่ถูกต้อง — ตรวจสอบเครื่องหมายวงเล็บและจุลภาค"))
      return undefined
    }
  }

  async function send(url: string, method: string, payload: unknown) {
    setBusy(true)
    const res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    })
    setBusy(false)
    return { res, body: await res.json().catch(() => ({})) }
  }

  async function handlePreview() {
    const data = parseRaw()
    if (data === undefined) return
    const { res, body } = await send(`/api/courses/${courseSlug}/graded-quizzes/preview`, "POST", { data })
    if (res.ok) {
      setPreview(body as Preview)
      setErrors([])
    } else {
      setPreview(null)
      setErrors(body.errors ?? fail(body.error ?? "ตรวจไม่สำเร็จ"))
    }
  }

  async function handleSave() {
    const data = parseRaw()
    if (data === undefined) return
    const { res, body } =
      mode === "create"
        ? await send(`/api/courses/${courseSlug}/graded-quizzes`, "POST", { data, weekId, milestoneLabId })
        : await send(`/api/courses/${courseSlug}/graded-quizzes/${gradedQuizId}`, "PUT", { data })
    if (!res.ok) {
      // 409: the quiz is locked and the file changes what a Student was asked (#144) — `errors` names each question.
      setErrors([...(res.status === 409 || res.status === 422 ? fail(body.error) : []), ...(body.errors ?? fail(body.error ?? "บันทึกไม่สำเร็จ"))])
      return
    }
    if (mode === "create") {
      notify("success", `สร้าง ${kindRules(body.gradedQuiz.kind).label} "${body.gradedQuiz.title}" เรียบร้อยแล้ว`)
      router.push(`${coursePath}/graded-quizzes/${body.gradedQuiz.id}`)
      router.refresh()
    } else {
      const regrade = body.regrade as RegradeReport | null
      notify(
        "success",
        `นำเข้าเป็น Version ${body.gradedQuiz.versionNo} เรียบร้อยแล้ว` +
          (regrade ? ` — regrade ${regrade.attempts} attempt เปลี่ยน ${regrade.changes.length} คะแนน` : "")
      )
      setRaw("")
      setPreview(null)
      onSaved?.()
    }
  }

  // A new Milestone Check is saved only with its Project Milestone chosen.
  const needsMilestone = mode === "create" && kindRules(parseKind(preview?.quiz.kind)).milestone
  const missingMilestone = needsMilestone && milestoneLabId === null

  return (
    <div className="flex flex-col gap-4 font-thai">
      <div className="rounded-xl border border-gray-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-slate-600">
            วางหรืออัปโหลด JSON <code className="rounded bg-slate-100 px-1">format 2</code> (kind{" "}
            <code className="rounded bg-slate-100 px-1">quiz</code>, <code className="rounded bg-slate-100 px-1">exit</code>{" "}
            หรือ <code className="rounded bg-slate-100 px-1">check</code>) — ข้อ mcq, trace, fill และ short
          </p>
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-slate-600 transition hover:bg-slate-50">
            <FaFileImport className="h-3.5 w-3.5" />
            เลือกไฟล์ .json
            <input
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={async (e) => {
                const file = e.target.files?.[0]
                e.target.value = ""
                if (!file) return
                setRaw(await file.text())
                setPreview(null)
                setErrors([])
              }}
            />
          </label>
        </div>
        <textarea
          value={raw}
          onChange={(e) => {
            setRaw(e.target.value)
            setPreview(null)
          }}
          rows={10}
          spellCheck={false}
          placeholder='{ "format": 2, "kind": "quiz", "key": "...", "title": "...", "timeLimitMin": 20, "sections": [ ... ] }'
          className="mt-3 w-full rounded-lg border border-gray-300 p-3 font-mono text-xs focus:border-secondary focus:outline-none"
        />

        {mode === "create" && (
          <label className="mt-3 flex items-center gap-2 text-sm text-slate-600">
            สัปดาห์
            <select
              value={weekId ?? ""}
              onChange={(e) => setWeekId(e.target.value ? Number(e.target.value) : null)}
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
          </label>
        )}

        {needsMilestone &&
          (milestones.length === 0 ? (
            <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
              Milestone Check ต้องผูกกับ Milestone ของโปรเจกต์ — ยังไม่มี Lab ที่ตั้งเป็น Milestone ของโปรเจกต์ในรายวิชานี้
            </p>
          ) : (
            <label className="mt-3 flex items-center gap-2 text-sm text-slate-600">
              Milestone
              <select
                value={milestoneLabId ?? ""}
                onChange={(e) => setMilestoneLabId(e.target.value ? Number(e.target.value) : null)}
                className="rounded-lg border border-gray-300 px-2 py-1"
              >
                <option value="">เลือก Milestone…</option>
                {milestones.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.weekNo !== null ? `สัปดาห์ที่ ${m.weekNo} · ` : ""}
                    {m.title}
                  </option>
                ))}
              </select>
            </label>
          ))}

        {errors.length > 0 && (
          <ul className="mt-3 flex flex-col gap-1 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            {errors.map((e, i) => (
              <li key={i}>
                {e.path && <code className="mr-2 rounded bg-red-100 px-1 font-mono text-xs">{e.path}</code>}
                {e.message}
              </li>
            ))}
          </ul>
        )}

        <div className="mt-4 flex justify-end gap-3">
          <button
            onClick={handlePreview}
            disabled={busy || !raw.trim()}
            className="inline-flex items-center gap-2 rounded-lg border border-gray-300 px-4 py-2 text-sm text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
          >
            <FaEye className="h-3.5 w-3.5" />
            {busy ? "กำลังตรวจและ verify…" : "ตรวจและดูตัวอย่าง"}
          </button>
          <button
            onClick={handleSave}
            disabled={busy || !preview || missingMilestone}
            title={!preview ? "กดตรวจและดูตัวอย่างก่อนบันทึก" : missingMilestone ? "เลือก Milestone ก่อนบันทึก" : undefined}
            className="rounded-lg bg-primary px-4 py-2 text-sm text-white transition hover:bg-primary-hover disabled:opacity-50"
          >
            {mode === "create" ? `บันทึก ${kindRules(parseKind(preview?.quiz.kind)).label}` : "บันทึกเป็น Version ใหม่"}
          </button>
        </div>
      </div>

      {preview && (
        <div className="flex flex-col gap-3">
          <div className="rounded-xl border border-gray-200 bg-white p-5">
            <h2 className="text-lg font-semibold text-primary">{preview.quiz.title}</h2>
            {preview.quiz.description && (
              <p className="mt-1 whitespace-pre-line text-sm text-slate-500">{preview.quiz.description}</p>
            )}
            <p className="mt-2 text-sm text-slate-600">
              {preview.quiz.sections.reduce((n, s) => n + s.questions.length, 0)} ข้อ · {preview.quiz.maxScore} คะแนน ·{" "}
              {preview.quiz.timeLimitMin} นาที
            </p>
            {preview.notices.map((n) => (
              <p key={n} className="mt-2 rounded-lg bg-yellow-50 px-3 py-2 text-sm text-yellow-800">
                {n}
              </p>
            ))}
          </div>
          <GradedQuizVerifyReport status={preview.verification.status} report={preview.verification} />
          <GradedQuizPreview quiz={preview.quiz} />
        </div>
      )}
    </div>
  )
}
