"use client"

import { useCallback, useEffect, useRef, useState, type ReactNode, type SyntheticEvent } from "react"
import { FaClock } from "react-icons/fa"
import { useUnsavedChangesGuard } from "@/components/shell/NavigationGuard"
import { isAnswered, type GradedAnswer, type GradedAnswers } from "@/lib/graded-quizzes/answers"
import type { StudentEventBody } from "@/lib/graded-quizzes/events"
import type { StudentAttempt, StudentQuestion, StudentSittingPayload } from "@/lib/graded-quizzes/student-view"

const DEBOUNCE_MS = 2_000
const PERIODIC_SAVE_MS = 15_000
const TRACE_HINT = "พิมพ์ทุกบรรทัดที่แสดงบนจอ ตามลำดับที่เกิดขึ้นจริง รวมข้อความจาก constructor และ destructor"

type SaveState = "saved" | "pending" | "saving" | "error"
const SAVE_LABEL: Record<SaveState, string> = {
  saved: "บันทึกแล้ว",
  pending: "ยังไม่บันทึก",
  saving: "กำลังบันทึก...",
  error: "บันทึกไม่สำเร็จ — จะลองใหม่",
}

function formatRemaining(ms: number) {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${m}:${String(s).padStart(2, "0")}`
}

/**
 * The running attempt (#136): answers save on their own — 2 s after an edit
 * and every 15 s — and the countdown runs to the server's deadline (corrected
 * by the server clock). At the deadline it saves what is left and submits.
 * With `antiCheat` (a Quiz, not an Exit Ticket — `kindRules`, #196) a written
 * answer takes no paste and leaving the page is noted.
 */
export function GradedQuizTaker({
  api,
  attempt,
  antiCheat,
  clockOffset,
  onFinished,
  onExpired,
}: {
  api: string
  attempt: StudentAttempt
  antiCheat: boolean
  clockOffset: number
  onFinished: (payload: StudentSittingPayload) => void
  onExpired: () => void
}) {
  const [responses, setResponses] = useState<GradedAnswers>(attempt.responses)
  const [saveState, setSaveState] = useState<SaveState>("saved")
  const [confirming, setConfirming] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const latest = useRef<GradedAnswers>(attempt.responses)
  const dirty = useRef(new Set<string>())
  const inFlight = useRef<Promise<void> | null>(null)
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null)
  const finishing = useRef(false)

  useUnsavedChangesGuard(saveState !== "saved")

  const deadline = Date.parse(attempt.deadlineAt)
  const remaining = deadline - (now + clockOffset)
  const questions = attempt.sections.flatMap((s) => s.questions)
  const numberOf = new Map(questions.map((q, i) => [q.id, i + 1]))

  /** Save every changed answer, one request at a time (each write replaces the attempt's answers). */
  const flush = useCallback(async (): Promise<boolean> => {
    if (inFlight.current) await inFlight.current
    if (dirty.current.size === 0) return true
    const run = (async () => {
      setSaveState("saving")
      for (const qid of [...dirty.current]) {
        dirty.current.delete(qid)
        const res = await fetch(`${api}/answers/${encodeURIComponent(qid)}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ answer: latest.current[qid] ?? null }),
        }).catch(() => null)
        if (!res?.ok) {
          dirty.current.add(qid)
          setSaveState("error")
          if (res?.status === 403) onExpired()
          return
        }
      }
      setSaveState(dirty.current.size > 0 ? "pending" : "saved")
    })()
    inFlight.current = run
    await run
    inFlight.current = null
    return dirty.current.size === 0
  }, [api, onExpired])

  const finish = useCallback(async (clockRanOut = false) => {
    if (finishing.current) return
    finishing.current = true
    setSubmitting(true)
    await flush()
    const res = await fetch(`${api}/submit`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ clockRanOut }),
    })
    const body = await res.json().catch(() => null)
    setSubmitting(false)
    if (res.ok && body) onFinished(body)
    else {
      finishing.current = false
      onExpired()
    }
  }, [api, flush, onFinished, onExpired])

  // The clock: tick each second; at the deadline save what is left and submit.
  useEffect(() => {
    const t = setInterval(() => {
      const tick = Date.now()
      setNow(tick)
      if (deadline - (tick + clockOffset) <= 0) void finish(true)
    }, 1000)
    return () => clearInterval(t)
  }, [deadline, clockOffset, finish])

  useEffect(() => {
    const t = setInterval(() => void flush(), PERIODIC_SAVE_MS)
    return () => clearInterval(t)
  }, [flush])

  useEffect(
    () => () => {
      if (debounce.current) clearTimeout(debounce.current)
    },
    []
  )

  /** Note an Attempt Event (#139) — best effort; `keepalive` lets it leave as the page hides. */
  const report = useCallback(
    (event: StudentEventBody) =>
      void fetch(`${api}/events`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(event),
        keepalive: true,
      }).catch(() => {}),
    [api]
  )

  // Leaving the page (another tab, another window, minimised) is noted with the server's time.
  useEffect(() => {
    if (!antiCheat) return
    const onChange = () => {
      if (document.visibilityState === "hidden") report({ kind: "visibility" })
    }
    document.addEventListener("visibilitychange", onChange)
    return () => document.removeEventListener("visibilitychange", onChange)
  }, [report, antiCheat])

  function setAnswer(qid: string, value: GradedAnswer | null) {
    const next = { ...latest.current }
    if (value === null) delete next[qid]
    else next[qid] = value
    latest.current = next
    setResponses(next)
    dirty.current.add(qid)
    setSaveState("pending")
    if (debounce.current) clearTimeout(debounce.current)
    debounce.current = setTimeout(() => void flush(), DEBOUNCE_MS)
  }

  const unanswered = questions.filter((q) => !isAnswered(responses[q.id]))
  const lowTime = remaining <= 60_000

  return (
    <div className="flex flex-col gap-4">
      <div className="sticky top-0 z-10 flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white/95 px-4 py-3 shadow-sm backdrop-blur">
        <span
          className={`inline-flex items-center gap-2 font-mono text-lg font-semibold ${
            lowTime ? "text-red-600" : "text-primary"
          }`}
          aria-label="เวลาที่เหลือ"
        >
          <FaClock className="h-4 w-4" />
          {formatRemaining(remaining)}
        </span>
        <span className={`text-xs ${saveState === "error" ? "text-red-600" : "text-slate-500"}`}>
          {SAVE_LABEL[saveState]}
        </span>
        <nav className="flex flex-wrap gap-1" aria-label="ข้อ">
          {questions.map((q) => (
            <a
              key={q.id}
              href={`#q-${q.id}`}
              className={`flex h-7 w-7 items-center justify-center rounded text-xs ${
                isAnswered(responses[q.id]) ? "bg-secondary text-white" : "border border-gray-300 text-slate-600"
              }`}
            >
              {numberOf.get(q.id)}
            </a>
          ))}
        </nav>
        <button
          onClick={() => setConfirming(true)}
          disabled={submitting}
          className="ml-auto rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white transition hover:bg-primary-hover disabled:opacity-50"
        >
          ส่งคำตอบ
        </button>
      </div>

      {confirming ? (
        <div className="rounded-xl border border-gray-200 bg-white p-6">
          <h2 className="text-base font-semibold text-primary">ยืนยันการส่ง</h2>
          {unanswered.length === 0 ? (
            <p className="mt-2 text-sm text-slate-600">ตอบครบทุกข้อแล้ว</p>
          ) : (
            <p className="mt-2 text-sm text-amber-700">
              ยังไม่ได้ตอบ {unanswered.length} ข้อ: {unanswered.map((q) => `ข้อ ${numberOf.get(q.id)}`).join(", ")}
            </p>
          )}
          <p className="mt-1 text-sm text-slate-500">ส่งแล้วแก้คำตอบไม่ได้</p>
          <div className="mt-4 flex gap-2">
            <button
              onClick={() => setConfirming(false)}
              className="rounded-lg border border-gray-300 px-4 py-2 text-sm text-slate-600 hover:bg-slate-50"
            >
              กลับไปทำต่อ
            </button>
            <button
              onClick={() => void finish()}
              disabled={submitting}
              className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary-hover disabled:opacity-50"
            >
              {submitting ? "กำลังส่ง..." : "ยืนยันส่ง"}
            </button>
          </div>
        </div>
      ) : (
        attempt.sections.map((section) => (
          <section key={section.id || "all"} className="flex flex-col gap-3">
            {section.title && <h3 className="text-base font-semibold text-primary">{section.title}</h3>}
            {section.questions.map((q) => (
              <QuestionCard
                key={q.id}
                no={numberOf.get(q.id) ?? 0}
                question={q}
                answer={responses[q.id]}
                onAnswer={(value) => setAnswer(q.id, value)}
                onPasteBlocked={antiCheat ? () => report({ kind: "paste_blocked", questionId: q.id }) : null}
              />
            ))}
          </section>
        ))
      )}
    </div>
  )
}

function QuestionCard({
  no,
  question: q,
  answer,
  onAnswer,
  onPasteBlocked,
}: {
  no: number
  question: StudentQuestion
  answer: GradedAnswer | undefined
  onAnswer: (value: GradedAnswer | null) => void
  /** null = paste allowed (an Exit Ticket, #196). */
  onPasteBlocked: (() => void) | null
}) {
  const text = typeof answer === "string" ? answer : ""
  // A written answer takes no pasted or dropped text; each try is noted (#139).
  const blockPaste = onPasteBlocked
    ? (e: SyntheticEvent) => {
        e.preventDefault()
        onPasteBlocked()
      }
    : undefined
  return (
    <div id={`q-${q.id}`} className="scroll-mt-24 rounded-xl border border-gray-200 bg-white p-5">
      <div className="flex items-center gap-2">
        <span className="text-sm font-semibold text-primary">ข้อ {no}.</span>
        <span className="ml-auto text-xs text-slate-500">
          {q.type === "short" && q.notScored ? "ไม่คิดคะแนน" : `${q.points} คะแนน`}
        </span>
      </div>
      <p className="mt-2 whitespace-pre-line text-sm text-slate-700">{q.prompt}</p>
      {q.code && (
        <pre className="mt-3 select-none overflow-x-auto rounded-lg bg-slate-900 p-3 font-mono text-xs leading-relaxed text-slate-100">
          {q.code}
        </pre>
      )}
      {q.type === "trace" && q.stdin && (
        <p className="mt-2 text-xs text-slate-500">
          ข้อมูลเข้า: <code className="select-none rounded bg-slate-100 px-1 font-mono">{q.stdin}</code>
        </p>
      )}

      <div className="mt-3">
        {q.type === "mcq" && (
          <ul className="flex flex-col gap-1.5">
            {q.choices.map((c) => (
              <li key={c.id}>
                <label
                  className={`flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 text-sm ${
                    answer === c.id ? "border-secondary bg-blue-50 text-slate-800" : "border-gray-200 text-slate-600"
                  }`}
                >
                  <input
                    type="radio"
                    name={`q-${q.id}`}
                    checked={answer === c.id}
                    onChange={() => onAnswer(c.id)}
                    className="mt-1"
                  />
                  <span className="font-medium">{c.letter}.</span>
                  <span className="flex-1 whitespace-pre-wrap">{c.text}</span>
                </label>
              </li>
            ))}
          </ul>
        )}
        {q.type === "trace" && (
          <TraceInput value={text} onChange={(v) => onAnswer(v === "" ? null : v)} onPasteAttempt={blockPaste} />
        )}
        {q.type === "fill" && (
          <FillInput
            question={q}
            value={typeof answer === "object" ? answer : {}}
            onChange={(v) => onAnswer(Object.values(v).some((x) => x !== "") ? v : null)}
          />
        )}
        {q.type === "short" && (
          <>
            <textarea
              value={text}
              onChange={(e) => onAnswer(e.target.value === "" ? null : e.target.value)}
              onPaste={blockPaste}
              onDrop={blockPaste}
              maxLength={q.maxChars ?? undefined}
              rows={5}
              className="w-full rounded-lg border border-gray-300 p-3 text-sm"
            />
            {q.maxChars && (
              <p className="mt-1 text-right text-xs text-slate-400">
                {text.length}/{q.maxChars} ตัวอักษร
              </p>
            )}
          </>
        )}
      </div>
    </div>
  )
}

/** A monospace box with line numbers; it grows with the answer so the numbers stay beside their lines. */
function TraceInput({
  value,
  onChange,
  onPasteAttempt,
}: {
  value: string
  onChange: (v: string) => void
  onPasteAttempt: ((e: SyntheticEvent) => void) | undefined
}) {
  const lines = Math.max(8, value.split("\n").length)
  return (
    <>
      <div className="flex overflow-hidden rounded-lg border border-gray-300 font-mono text-sm leading-6">
        <div aria-hidden className="select-none bg-slate-50 px-2 py-2 text-right text-slate-400">
          {Array.from({ length: lines }, (_, i) => (
            <div key={i}>{i + 1}</div>
          ))}
        </div>
        <textarea
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onPaste={onPasteAttempt}
          onDrop={onPasteAttempt}
          rows={lines}
          spellCheck={false}
          wrap="off"
          className="flex-1 resize-none overflow-x-auto px-3 py-2 leading-6 outline-none"
        />
      </div>
      <p className="mt-1 text-xs text-slate-500">{TRACE_HINT}</p>
    </>
  )
}

const PLACEHOLDER = /\[\[([^\]]+)\]\]/g

function FillInput({
  question: q,
  value,
  onChange,
}: {
  question: Extract<StudentQuestion, { type: "fill" }>
  value: Record<string, string>
  onChange: (v: Record<string, string>) => void
}) {
  const parts: ReactNode[] = []
  let last = 0
  for (const m of q.template.matchAll(PLACEHOLDER)) {
    parts.push(<span key={`t${last}`} className="select-none">{q.template.slice(last, m.index)}</span>)
    const blank = q.blanks.find((b) => b.id === m[1].trim())
    if (blank) {
      const set = (v: string) => onChange({ ...value, [blank.id]: v })
      parts.push(
        blank.kind === "select" ? (
          <select
            key={m.index}
            value={value[blank.id] ?? ""}
            onChange={(e) => set(e.target.value)}
            className="mx-1 rounded border border-gray-300 px-1 py-0.5 text-sm"
          >
            <option value="">— เลือก —</option>
            {blank.options.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>
        ) : (
          <input
            key={m.index}
            value={value[blank.id] ?? ""}
            onChange={(e) => set(e.target.value)}
            maxLength={200}
            className="mx-1 w-32 rounded border border-gray-300 px-1 py-0.5 font-mono text-sm"
          />
        )
      )
    }
    last = (m.index ?? 0) + m[0].length
  }
  parts.push(<span key={`t${last}`} className="select-none">{q.template.slice(last)}</span>)
  return <p className="whitespace-pre-line text-sm leading-9 text-slate-700">{parts}</p>
}
