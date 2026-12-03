"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { FaArrowLeft, FaCheck, FaDesktop, FaFileCsv, FaRandom, FaTimes } from "react-icons/fa"
import {
  SAMPLE_SIZE,
  drawSample,
  exitProjectorQuestions,
  type ExitQuestionReport,
  type ExitTicketReport as Report,
} from "@/lib/graded-quizzes/exit-report"
import type { AnswerCount } from "@/lib/graded-quizzes/report"

type Short = Extract<ExitQuestionReport, { type: "short" }>

/**
 * Staff (TA reads): the Exit Ticket report (#198) — submitted out of enrolled,
 * mcq picks per choice, the common wrong trace outputs, every short answer with
 * no name (a sample of 15 drawn again on "สุ่ม", a search box), the file's
 * sample answer and rubric beside it; "ฉายบนจอ" shows the mcq + trace part over
 * the screen for the next class; the CSV has the names.
 */
export function ExitTicketReport({ courseSlug, gradedQuizId, backPath }: { courseSlug: string; gradedQuizId: number; backPath: string }) {
  const [group, setGroup] = useState<string | null>(null)
  const [report, setReport] = useState<Report | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [projecting, setProjecting] = useState(false)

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
        <FaArrowLeft className="h-3 w-3" /> กลับไปหน้า Exit Ticket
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
            <div className="ml-auto flex flex-wrap gap-2">
              <button onClick={() => setProjecting(true)} className={toolButton}>
                <FaDesktop className="h-3.5 w-3.5 text-slate-500" />
                ฉายบนจอ
              </button>
              <a href={`${api}/report/export`} className={toolButton}>
                <FaFileCsv className="h-3.5 w-3.5 text-green-700" />
                ส่งออก CSV
              </a>
            </div>
          </div>

          <div className="rounded-xl border border-gray-200 bg-white p-5 text-sm text-slate-600">
            ส่งแล้ว <span className="text-lg font-semibold text-primary">{report.overview.submitted}</span> /{" "}
            {report.overview.enrolled} คน
          </div>

          {report.questions.map((q) => (
            // Keyed by the Group too: another Group's answers start a fresh sample and search.
            <QuestionCard key={`${report.group ?? "*"}:${q.id}`} q={q} />
          ))}

          {projecting && <Projector report={report} onClose={() => setProjecting(false)} />}
        </>
      )}
    </div>
  )
}

const toolButton =
  "inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm text-slate-700 transition hover:bg-slate-50"

function Heading({ q }: { q: ExitQuestionReport }) {
  return (
    <h3 className="font-medium text-primary">
      ข้อ {q.no} <span className="font-mono text-xs text-slate-400">{q.id}</span>
      {q.topic && <span className="ml-2 text-xs font-normal text-slate-500">{q.topic}</span>}
    </h3>
  )
}

function QuestionCard({ q }: { q: ExitQuestionReport }) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <Heading q={q} />
        {(q.type === "trace" || q.type === "fill") && (
          <p className="text-sm text-slate-600">ได้เต็ม {q.fullPercent === null ? "–" : `${q.fullPercent}%`}</p>
        )}
      </div>
      <p className="mt-1 whitespace-pre-line text-sm text-slate-600">{q.prompt}</p>
      {q.type === "mcq" && <Choices q={q} />}
      {q.type === "trace" && <WrongAnswers items={q.wrong} />}
      {q.type === "short" && <ShortAnswers q={q} />}
    </div>
  )
}

function Choices({ q, large }: { q: Extract<ExitQuestionReport, { type: "mcq" }>; large?: boolean }) {
  return (
    <ul className={`mt-3 flex flex-col ${large ? "gap-3 text-xl" : "gap-1.5 text-sm"}`}>
      {q.choices.map((c) => (
        <li key={c.id} className="flex items-center gap-3">
          <span className="w-5">{c.correct && <FaCheck className="h-3.5 w-3.5 text-green-600" />}</span>
          <span className="flex-1 whitespace-pre-line text-slate-700">{c.text}</span>
          <span className="relative h-3 w-40 overflow-hidden rounded-full bg-slate-100">
            <span
              className={`absolute inset-y-0 left-0 ${c.correct ? "bg-green-500" : "bg-slate-400"}`}
              style={{ width: `${c.percent}%` }}
            />
          </span>
          <span className="w-24 text-right tabular-nums text-slate-500">
            {c.percent}% <span className="text-xs">({c.count})</span>
          </span>
        </li>
      ))}
    </ul>
  )
}

function WrongAnswers({ items, large }: { items: AnswerCount[]; large?: boolean }) {
  return (
    <div className="mt-3">
      <p className="text-xs font-medium text-slate-500">คำตอบผิดที่พบบ่อย (หลังตัดช่องว่าง / บรรทัดว่าง)</p>
      {items.length === 0 ? (
        <p className="mt-1 text-sm text-slate-400">ไม่มี</p>
      ) : (
        <ul className="mt-1 flex flex-col gap-1.5">
          {items.map((a) => (
            <li key={a.text} className="flex items-start gap-3">
              <span
                className={`flex-1 whitespace-pre rounded bg-slate-50 px-2 py-1 font-mono text-slate-700 ${large ? "text-base" : "text-xs"}`}
              >
                {a.text}
              </span>
              <span className="text-sm text-slate-500">{a.count} คน</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function ShortAnswers({ q }: { q: Short }) {
  const [sample, setSample] = useState(q.sample)
  const [search, setSearch] = useState("")
  const found = useMemo(() => {
    const term = search.trim().toLowerCase()
    return term ? q.answers.filter((a) => a.toLowerCase().includes(term)) : q.answers
  }, [q.answers, search])

  return (
    <div className="mt-3 grid gap-4 lg:grid-cols-[2fr_1fr]">
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-slate-500">
            {q.answers.length} คำตอบ · ไม่แสดงชื่อ
          </span>
          <button
            onClick={() => setSample(drawSample(q.answers, SAMPLE_SIZE, Math.random))}
            disabled={q.answers.length === 0}
            className={`${toolButton} ml-auto disabled:opacity-50`}
          >
            <FaRandom className="h-3 w-3" />
            สุ่ม {SAMPLE_SIZE} คำตอบ
          </button>
        </div>
        <AnswerList answers={sample} empty="ยังไม่มีคำตอบ" />
        <p className="mt-2 text-xs font-medium text-slate-500">ทุกคำตอบ</p>
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="ค้นหาคำในคำตอบ"
          aria-label={`ค้นหาคำตอบ ${q.id}`}
          className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm"
        />
        <AnswerList answers={found} empty="ไม่พบคำตอบ" />
      </div>
      <aside className="flex flex-col gap-3 rounded-lg bg-slate-50 p-3 text-sm">
        <div>
          <p className="text-xs font-medium text-slate-500">แนวคำตอบ</p>
          <p className="mt-1 whitespace-pre-wrap text-slate-700">{q.sampleAnswer || "–"}</p>
        </div>
        {q.rubric.length > 0 && (
          <div>
            <p className="text-xs font-medium text-slate-500">ประเด็นที่ควรมี</p>
            <ul className="mt-1 list-disc pl-5 text-slate-700">
              {q.rubric.map((r) => (
                <li key={r.id}>{r.text}</li>
              ))}
            </ul>
          </div>
        )}
      </aside>
    </div>
  )
}

function AnswerList({ answers, empty }: { answers: string[]; empty: string }) {
  if (answers.length === 0) return <p className="text-sm text-slate-400">{empty}</p>
  return (
    <ol className="flex flex-col gap-1.5">
      {answers.map((a, i) => (
        <li key={`${i}-${a}`} className="whitespace-pre-wrap rounded-lg border border-gray-100 px-3 py-2 text-sm text-slate-700">
          {a}
        </li>
      ))}
    </ol>
  )
}

/** The mcq + trace part over the whole screen, large, for the next class — no names, no short answers. */
function Projector({ report, onClose }: { report: Report; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-[60] overflow-y-auto bg-white font-thai">
      <div className="sticky top-0 flex justify-end gap-2 border-b border-gray-200 bg-white px-6 py-3">
        <button
          onClick={() => void document.documentElement.requestFullscreen?.().catch(() => {})}
          className={toolButton}
        >
          เต็มจอ
        </button>
        <button onClick={onClose} className={toolButton} aria-label="ปิดการฉาย">
          <FaTimes className="h-3.5 w-3.5" /> ปิด
        </button>
      </div>
      <div className="mx-auto flex max-w-5xl flex-col gap-10 px-8 py-8">
        {exitProjectorQuestions(report).map((q) => (
          <section key={q.id}>
            <p className="text-sm text-slate-400">ข้อ {q.no}</p>
            <p className="mt-1 whitespace-pre-line text-2xl text-slate-800">{q.prompt}</p>
            {q.code && (
              <pre className="mt-3 overflow-x-auto rounded-lg bg-slate-900 p-4 font-mono text-base text-slate-100">{q.code}</pre>
            )}
            {q.type === "mcq" && <Choices q={q} large />}
            {q.type === "trace" && (
              <>
                <p className="mt-3 text-xl text-slate-700">ได้เต็ม {q.fullPercent === null ? "–" : `${q.fullPercent}%`}</p>
                <WrongAnswers items={q.wrong} large />
              </>
            )}
          </section>
        ))}
      </div>
    </div>
  )
}
