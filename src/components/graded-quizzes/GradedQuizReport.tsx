"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { FaArrowLeft, FaCheck, FaFileExcel } from "react-icons/fa"
import { QUESTION_TYPE_LABELS } from "@/lib/graded-quizzes/labels"
import type { AnswerCount, GradedQuizReport as Report, QuestionReport } from "@/lib/graded-quizzes/report"

const fmt = (n: number | null) => (n === null ? "–" : Number.isInteger(n) ? String(n) : n.toFixed(2))

/**
 * Staff (TA reads): the Graded Quiz report (#145) — the overview, then per
 * question its share of full marks and average, mcq picks by choice text,
 * the common wrong trace outputs / fill answers, the average per Variant;
 * narrowed by Group, exportable to Excel.
 */
export function GradedQuizReport({ courseSlug, gradedQuizId, backPath }: { courseSlug: string; gradedQuizId: number; backPath: string }) {
  const [group, setGroup] = useState<string | null>(null)
  const [report, setReport] = useState<Report | null>(null)
  const [error, setError] = useState<string | null>(null)

  const api = `/api/courses/${courseSlug}/graded-quizzes/${gradedQuizId}`
  const query = group === null ? "" : `?group=${encodeURIComponent(group)}`

  useEffect(() => {
    let cancelled = false
    fetch(`${api}/report${query}`, { cache: "no-store" })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}))
        if (cancelled) return
        if (res.ok) setReport(body)
        else setError(body.error ?? "โหลดรายงานไม่สำเร็จ")
      })
      .catch(() => !cancelled && setError("โหลดรายงานไม่สำเร็จ"))
    return () => {
      cancelled = true
    }
  }, [api, query])

  return (
    <div className="flex flex-col gap-4">
      <Link href={backPath} className="inline-flex w-fit items-center gap-1.5 text-sm text-secondary hover:underline">
        <FaArrowLeft className="h-3 w-3" /> กลับไปหน้าแบบทดสอบย่อย
      </Link>
      {error && <p className="text-sm text-red-600">{error}</p>}
      {!error && !report && <p className="text-sm text-slate-400">กำลังโหลด...</p>}
      {report && (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <select
              value={group ?? "*"}
              onChange={(e) => setGroup(e.target.value === "*" ? null : e.target.value)}
              className="rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-sm text-slate-700"
            >
              <option value="*">ทุกกลุ่ม</option>
              {report.groups.map((g) => (
                <option key={g.key} value={g.key}>
                  {g.label}
                </option>
              ))}
            </select>
            <a
              href={`${api}/report/export${query}`}
              className="ml-auto inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm text-slate-700 transition hover:bg-slate-50"
            >
              <FaFileExcel className="h-3.5 w-3.5 text-green-700" />
              ส่งออก Excel
            </a>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-xl border border-gray-200 bg-white p-5 text-sm text-slate-600">
              ส่งแล้ว <span className="text-lg font-semibold text-primary">{report.overview.submitted}</span> / {report.overview.enrolled} คน
            </div>
            <div className="rounded-xl border border-gray-200 bg-white p-5 text-sm text-slate-600">
              คะแนนเฉลี่ย <span className="text-lg font-semibold text-primary">{fmt(report.overview.average)}</span> / {report.overview.max}
              <span className="ml-2 text-xs text-slate-400">
                (จาก {report.overview.complete} คนที่ตรวจครบ
                {report.overview.graded > report.overview.complete && ` · อีก ${report.overview.graded - report.overview.complete} คนรอตรวจข้อตอบสั้น`})
              </span>
            </div>
          </div>

          {report.questions.map((q) => (
            <QuestionCard key={q.id} q={q} />
          ))}
        </>
      )}
    </div>
  )
}

function QuestionCard({ q }: { q: QuestionReport }) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-medium text-primary">
          ข้อ {q.no} <span className="font-mono text-xs text-slate-400">{q.id}</span>
          <span className="ml-2 text-xs font-normal text-slate-500">
            {QUESTION_TYPE_LABELS[q.type]}
            {q.topic && ` · ${q.topic}`}
          </span>
        </h3>
        <p className="text-sm text-slate-600">
          ได้เต็ม {q.fullPercent === null ? "–" : `${fmt(q.fullPercent)}%`} · เฉลี่ย {fmt(q.average)} / {q.points}
          <span className="ml-1 text-xs text-slate-400">({q.scored} คน)</span>
        </p>
      </div>

      {q.choices && (
        <ul className="mt-3 flex flex-col gap-1.5 text-sm">
          {q.choices.map((c, _, all) => {
            const total = all.reduce((n, x) => n + x.count, 0)
            return (
              <li key={c.id} className="flex items-center gap-2">
                <span className="w-4">{c.correct && <FaCheck className="h-3 w-3 text-green-600" />}</span>
                <span className="flex-1 whitespace-pre-line text-slate-700">{c.text}</span>
                <span className="w-24 text-right text-slate-500">
                  {c.count} คน{total > 0 && ` (${Math.round((100 * c.count) / total)}%)`}
                </span>
              </li>
            )
          })}
        </ul>
      )}

      {q.variants?.map((v) => (
        <WrongAnswers key={v.id} title={`variant ${v.id}: คำตอบผิดที่ซ้ำกันบ่อย (หลัง normalize)`} items={v.wrongAnswers} block />
      ))}

      {q.blanks?.map((b) => (
        <WrongAnswers key={b.id} title={`ช่อง ${b.id}: คำตอบผิดที่พบบ่อย`} items={b.wrong} />
      ))}

      {q.variants && (
        <p className="mt-3 text-sm text-slate-600">
          เฉลี่ยต่อ variant:{" "}
          {q.variants.map((v) => `${v.id} ${fmt(v.average)} (${v.scored} คน)`).join(" · ")}
        </p>
      )}
    </div>
  )
}

function WrongAnswers({ title, items, block }: { title: string; items: AnswerCount[]; block?: boolean }) {
  return (
    <div className="mt-3">
      <p className="text-xs font-medium text-slate-500">{title}</p>
      {items.length === 0 ? (
        <p className="mt-1 text-sm text-slate-400">ไม่มี</p>
      ) : (
        <ul className="mt-1 flex flex-col gap-1 text-sm">
          {items.map((a) => (
            <li key={a.text} className="flex items-start gap-3">
              <span className={`flex-1 text-slate-700 ${block ? "whitespace-pre rounded bg-slate-50 px-2 py-1 font-mono text-xs" : ""}`}>
                {a.text}
              </span>
              <span className="text-slate-500">{a.count} คน</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
