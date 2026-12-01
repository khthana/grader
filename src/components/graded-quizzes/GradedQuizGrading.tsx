"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { FaArrowLeft, FaArrowRight, FaCheck, FaEye, FaEyeSlash } from "react-icons/fa"
import { useToast } from "@/components/shell/ToastProvider"
import { nextToReview, type GradingQueue, type QueueItem, type ShortQuestionInfo } from "@/lib/graded-quizzes/grading-queue"
import { rubricSum } from "@/lib/graded-quizzes/rubric"

type QuestionProgress = ShortQuestionInfo & { total: number; remaining: number }

const formatTime = (iso: string) => new Date(iso).toLocaleString("th-TH", { dateStyle: "medium", timeStyle: "short" })

/**
 * Staff (TA too): review short answers one question at a time (#142) — every
 * answer to it in a list, without names unless asked; tick the rubric (the
 * score is its sum), give other points with a reason, write a comment.
 */
export function GradedQuizGrading({
  courseSlug,
  gradedQuizId,
  initialQuestionId,
  backPath,
}: {
  courseSlug: string
  gradedQuizId: number
  initialQuestionId: string | null
  backPath: string
}) {
  const api = `/api/courses/${courseSlug}/graded-quizzes/${gradedQuizId}`
  const [questions, setQuestions] = useState<QuestionProgress[] | null>(null)
  const [questionId, setQuestionId] = useState<string | null>(initialQuestionId)
  const [showNames, setShowNames] = useState(false)
  const [queue, setQueue] = useState<GradingQueue | null>(null)
  const [selected, setSelected] = useState<number | null>(null)

  const loadQuestions = useCallback(
    () =>
      fetch(`${api}/grading`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { questions: QuestionProgress[] } | null) => {
          if (d) setQuestions(d.questions)
        })
        .catch(() => {}),
    [api]
  )
  useEffect(() => {
    loadQuestions()
  }, [loadQuestions])

  const current = questionId ?? questions?.[0]?.id ?? null

  const loadQueue = useCallback(
    (qid: string, names: boolean) =>
      fetch(`${api}/grading/${encodeURIComponent(qid)}${names ? "?names=1" : ""}`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null) as Promise<GradingQueue | null>,
    [api]
  )
  useEffect(() => {
    if (!current) return
    let cancelled = false
    loadQueue(current, showNames).then((q) => {
      if (cancelled || !q) return
      setQueue(q)
      setSelected((s) => (s !== null && q.items.some((i) => i.attemptId === s) ? s : nextToReview(q.items, -1)))
    })
    return () => {
      cancelled = true
    }
  }, [current, showNames, loadQueue])

  if (questions === null) return <p className="text-sm text-slate-400">กำลังโหลด…</p>
  if (questions.length === 0) {
    return <p className="rounded-xl border border-gray-200 bg-white p-5 text-sm text-slate-500">แบบทดสอบย่อยนี้ไม่มีข้อตอบสั้น</p>
  }

  const items = queue?.question.id === current ? queue.items : []
  const index = items.findIndex((i) => i.attemptId === selected)
  const item = index >= 0 ? items[index] : null

  async function onSaved(advance: boolean) {
    if (!current) return
    const [q] = await Promise.all([loadQueue(current, showNames), loadQuestions()])
    if (!q) return
    setQueue(q)
    if (advance) setSelected(nextToReview(q.items, index) ?? selected)
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link href={backPath} className="inline-flex items-center gap-2 text-sm text-slate-500 hover:text-primary">
          <FaArrowLeft className="h-3 w-3" /> กลับไปหน้าแบบทดสอบ
        </Link>
        <button
          onClick={() => setShowNames((v) => !v)}
          className="inline-flex items-center gap-2 rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-slate-600 transition hover:bg-slate-50"
        >
          {showNames ? <FaEyeSlash className="h-3.5 w-3.5" /> : <FaEye className="h-3.5 w-3.5" />}
          {showNames ? "ซ่อนชื่อ" : "แสดงชื่อ"}
        </button>
      </div>

      {questions.length > 1 && (
        <div className="flex flex-wrap gap-2">
          {questions.map((q) => (
            <button
              key={q.id}
              onClick={() => {
                setQuestionId(q.id)
                setSelected(null)
              }}
              className={`rounded-lg border px-3 py-1.5 text-sm transition ${
                q.id === current ? "border-primary bg-primary text-white" : "border-gray-300 text-slate-600 hover:bg-slate-50"
              }`}
            >
              ข้อ {q.no} · เหลือ {q.remaining}/{q.total}
            </button>
          ))}
        </div>
      )}

      {queue && queue.question.id === current && (
        <>
          <QuestionCard question={queue.question} remaining={queue.remaining} total={queue.total} />
          {items.length === 0 ? (
            <p className="rounded-xl border border-gray-200 bg-white p-5 text-sm text-slate-500">ยังไม่มีคำตอบให้ตรวจ</p>
          ) : (
            <div className="grid gap-4 lg:grid-cols-[14rem_1fr]">
              <ul className="flex max-h-[28rem] flex-col gap-1 overflow-y-auto rounded-xl border border-gray-200 bg-white p-2 lg:max-h-[40rem]">
                {items.map((it, i) => (
                  <li key={it.attemptId}>
                    <button
                      onClick={() => setSelected(it.attemptId)}
                      className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm transition ${
                        it.attemptId === selected ? "bg-primary/10 text-primary" : "text-slate-600 hover:bg-slate-50"
                      }`}
                    >
                      <span className="truncate">{it.student ? it.student.name || "—" : `คำตอบ ${i + 1}`}</span>
                      {it.review ? (
                        <span className="flex shrink-0 items-center gap-1 text-xs text-green-700">
                          <FaCheck className="h-3 w-3" /> {it.points}
                        </span>
                      ) : (
                        <span className="shrink-0 text-xs text-amber-600">รอตรวจ</span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
              {item && (
                <ReviewForm
                  key={`${item.attemptId}/${item.review?.reviewedAt ?? ""}`}
                  api={api}
                  question={queue.question}
                  item={item}
                  no={index + 1}
                  hasNext={items.length > 1}
                  onNext={() => setSelected(items[(index + 1) % items.length].attemptId)}
                  onSaved={onSaved}
                />
              )}
            </div>
          )}
        </>
      )}
    </div>
  )
}

function QuestionCard({ question, remaining, total }: { question: ShortQuestionInfo; remaining: number; total: number }) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2 className="font-semibold text-primary">
          ข้อ {question.no} · {question.points} คะแนน
        </h2>
        <span className={`rounded-full px-3 py-1 text-sm ${remaining === 0 ? "bg-green-100 text-green-800" : "bg-amber-100 text-amber-800"}`}>
          {remaining === 0 ? `ตรวจครบ ${total} คำตอบ` : `เหลือ ${remaining} จาก ${total} คำตอบ`}
        </span>
      </div>
      <p className="mt-2 whitespace-pre-wrap text-sm text-slate-700">{question.prompt}</p>
      {question.code && (
        <pre className="mt-2 overflow-x-auto rounded-lg bg-slate-900 p-3 font-mono text-xs text-slate-100">{question.code}</pre>
      )}
      {question.sample && (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer text-slate-500">คำตอบตัวอย่าง</summary>
          <p className="mt-1 whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-slate-600">{question.sample}</p>
        </details>
      )}
    </div>
  )
}

function ReviewForm({
  api,
  question,
  item,
  no,
  hasNext,
  onNext,
  onSaved,
}: {
  api: string
  question: ShortQuestionInfo
  item: QueueItem
  no: number
  hasNext: boolean
  onNext: () => void
  onSaved: (advance: boolean) => Promise<void>
}) {
  const { notify } = useToast()
  const [ticked, setTicked] = useState<string[]>(item.review?.rubricIds ?? [])
  const sum = rubricSum(question, ticked)
  const reviewedSum = item.review ? rubricSum(question, item.review.rubricIds) : null
  // Other points only when the saved review gave them; otherwise the score follows the ticks.
  const [points, setPoints] = useState<string>(item.review && item.review.points !== reviewedSum ? String(item.review.points) : "")
  const [reason, setReason] = useState(item.review?.reason ?? "")
  const [comment, setComment] = useState(item.review?.comment ?? "")
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)

  const other = points.trim() === "" ? null : Number(points)
  const differs = other !== null && other !== sum

  async function save(advance: boolean) {
    setBusy(true)
    const res = await fetch(`${api}/attempts/${item.attemptId}/scores/${encodeURIComponent(question.id)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rubricIds: ticked, points: other, reason: differs ? reason : "", comment }),
    })
    setBusy(false)
    if (!res.ok) {
      const body = await res.json().catch(() => null)
      setErrors(body?.errors ?? {})
      return notify("error", body?.error ?? "บันทึกไม่สำเร็จ")
    }
    setErrors({})
    notify("success", "บันทึกแล้ว")
    await onSaved(advance)
  }

  return (
    <div className="flex flex-col gap-4 rounded-xl border border-gray-200 bg-white p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="font-medium text-slate-700">
          {item.student ? `${item.student.name} · ${item.student.idCode ?? "—"}` : `คำตอบ ${no}`}
        </span>
        {item.review && (
          <span className="text-xs text-slate-400">
            ตรวจโดย {item.review.reviewer?.name ?? "—"} · {formatTime(item.review.reviewedAt)}
          </span>
        )}
      </div>
      {/* Rendered as text — React escapes it, so an answer can never be HTML. */}
      <p className="whitespace-pre-wrap break-words rounded-lg bg-slate-50 p-4 text-sm text-slate-800">{item.answer}</p>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium text-slate-700">Rubric</legend>
        {question.rubric.map((r) => (
          <label key={r.id} className="flex items-start gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              className="mt-1"
              checked={ticked.includes(r.id)}
              onChange={(e) => setTicked((t) => (e.target.checked ? [...t, r.id] : t.filter((x) => x !== r.id)))}
            />
            <span className="flex-1">{r.text}</span>
            <span className="shrink-0 text-xs text-slate-500">{r.points} คะแนน</span>
          </label>
        ))}
        {errors.rubricIds && <p className="text-xs text-red-600">{errors.rubricIds}</p>}
      </fieldset>

      <div className="flex flex-wrap items-end gap-4 text-sm">
        <p className="text-slate-600">
          ผลรวม rubric <span className="font-semibold text-slate-800">{sum}</span> / {question.points}
        </p>
        <label className="flex flex-col gap-1 text-slate-600">
          ให้คะแนนอื่น (ไม่บังคับ)
          <input
            type="number"
            min={0}
            max={question.points}
            step={0.01}
            value={points}
            onChange={(e) => setPoints(e.target.value)}
            placeholder={String(sum)}
            className="w-28 rounded-lg border border-gray-300 px-2 py-1"
          />
        </label>
      </div>
      {errors.points && <p className="-mt-2 text-xs text-red-600">{errors.points}</p>}
      {differs && (
        <label className="flex flex-col gap-1 text-sm text-slate-600">
          เหตุผลที่ให้คะแนนต่างจาก rubric (เห็นเฉพาะผู้สอน)
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="rounded-lg border border-gray-300 px-3 py-1.5"
          />
          {errors.reason && <span className="text-xs text-red-600">{errors.reason}</span>}
        </label>
      )}
      <label className="flex flex-col gap-1 text-sm text-slate-600">
        Comment ถึงนักศึกษา (เห็นหลังประกาศผล)
        <textarea
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          rows={3}
          className="rounded-lg border border-gray-300 px-3 py-2"
        />
        {errors.comment && <span className="text-xs text-red-600">{errors.comment}</span>}
      </label>

      <div className="flex flex-wrap justify-end gap-2">
        {hasNext && (
          <button
            onClick={onNext}
            disabled={busy}
            className="inline-flex items-center gap-2 rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-slate-600 transition hover:bg-slate-50 disabled:opacity-50"
          >
            ถัดไป <FaArrowRight className="h-3 w-3" />
          </button>
        )}
        <button
          onClick={() => save(false)}
          disabled={busy}
          className="rounded-lg border border-primary px-3 py-1.5 text-sm text-primary transition hover:bg-primary/5 disabled:opacity-50"
        >
          บันทึก
        </button>
        <button
          onClick={() => save(true)}
          disabled={busy}
          className="rounded-lg bg-primary px-3 py-1.5 text-sm text-white transition hover:bg-primary-hover disabled:opacity-50"
        >
          {busy ? "กำลังบันทึก…" : "บันทึกและถัดไป"}
        </button>
      </div>
    </div>
  )
}
