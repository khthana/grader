"use client"

import { useState, type ReactNode } from "react"
import { FaCheck } from "react-icons/fa"
import type { FillBlank, GradedQuestion, GradedQuizContent, TraceVariant } from "@/lib/graded-quizzes/import"
import { QUESTION_TYPE_LABELS } from "@/lib/graded-quizzes/labels"


const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"

/**
 * Staff preview of a Graded Quiz as a Student sees it — every answer box
 * read-only — with a variant picker per trace question and an optional answer
 * key. Takes the staff-only parsed file: never render it for Students.
 */
export function GradedQuizPreview({ quiz }: { quiz: GradedQuizContent }) {
  const [showKey, setShowKey] = useState(false)
  // Questions are numbered 1, 2, 3 … straight through the sections.
  const firstNo = quiz.sections.map((_, si) =>
    quiz.sections.slice(0, si).reduce((n, s) => n + s.questions.length, 1)
  )
  return (
    <div className="flex flex-col gap-4 font-thai">
      <div className="flex items-center justify-between rounded-xl border border-gray-200 bg-white px-5 py-3">
        <p className="text-sm text-slate-600">
          ตัวอย่างแบบที่นักศึกษาเห็น · ช่องตอบอ่านอย่างเดียว
          {quiz.shuffle.choices && " · ลำดับตัวเลือกจะถูกสุ่มต่อคน"}
        </p>
        <label className="flex items-center gap-2 text-sm text-slate-600">
          <input type="checkbox" checked={showKey} onChange={(e) => setShowKey(e.target.checked)} />
          แสดงเฉลย
        </label>
      </div>
      {quiz.sections.map((section, si) => (
        <section key={`${section.id}-${si}`} className="flex flex-col gap-3">
          {section.title && <h3 className="text-base font-semibold text-primary">{section.title}</h3>}
          <ol className="flex flex-col gap-3">
            {section.questions.map((q, qi) => (
              <QuestionCard key={q.id} no={firstNo[si] + qi} question={q} showKey={showKey} />
            ))}
          </ol>
        </section>
      ))}
    </div>
  )
}

function QuestionCard({ no, question: q, showKey }: { no: number; question: GradedQuestion; showKey: boolean }) {
  const [variantId, setVariantId] = useState(q.type === "trace" ? q.variants[0]?.id : undefined)
  const variant: TraceVariant | undefined =
    q.type === "trace" ? (q.variants.find((v) => v.id === variantId) ?? q.variants[0]) : undefined
  const code = variant ? variant.code : q.code

  return (
    <li className="rounded-xl border border-gray-200 bg-white p-5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold text-primary">ข้อ {no}.</span>
        <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-500">{q.id}</span>
        <span className="rounded-full bg-blue-50 px-2 py-0.5 text-xs text-secondary">{QUESTION_TYPE_LABELS[q.type]}</span>
        {q.topic && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-500">{q.topic}</span>}
        <span className="ml-auto text-xs text-slate-500">
          {q.type === "short" && q.notScored ? "ไม่คิดคะแนน" : `${q.points} คะแนน`}
        </span>
        {q.type === "trace" && q.variants.length > 1 && (
          <select
            value={variant?.id}
            onChange={(e) => setVariantId(e.target.value)}
            aria-label="เลือก variant"
            className="rounded-lg border border-gray-300 px-2 py-0.5 text-xs"
          >
            {q.variants.map((v) => (
              <option key={v.id} value={v.id}>
                variant {v.id}
              </option>
            ))}
          </select>
        )}
      </div>
      <p className="mt-2 whitespace-pre-line text-sm text-slate-700">{q.prompt}</p>
      {code && (
        <pre className="mt-3 overflow-x-auto rounded-lg bg-slate-900 p-3 font-mono text-xs leading-relaxed text-slate-100">
          {code}
        </pre>
      )}
      {variant?.stdin && (
        <p className="mt-2 text-xs text-slate-500">
          ข้อมูลเข้า: <code className="rounded bg-slate-100 px-1 font-mono">{variant.stdin}</code>
        </p>
      )}

      <div className="mt-3">
        {q.type === "mcq" && (
          <ul className="flex flex-col gap-1.5">
            {q.choices.map((c, i) => {
              const marked = showKey && c.correct
              return (
                <li
                  key={c.id}
                  className={`flex items-start gap-2 rounded-lg border px-3 py-1.5 text-sm ${
                    marked ? "border-green-200 bg-green-50 text-green-800" : "border-gray-200 text-slate-600"
                  }`}
                >
                  <input type="radio" disabled className="mt-1" />
                  <span className="font-medium">{LETTERS[i]}.</span>
                  <span className="flex-1 whitespace-pre-wrap">{c.text}</span>
                  {marked && <FaCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-green-600" />}
                </li>
              )
            })}
          </ul>
        )}
        {q.type === "trace" && (
          <textarea
            disabled
            rows={6}
            placeholder="นักศึกษาพิมพ์ผลลัพธ์ทีละบรรทัดที่นี่"
            className="w-full rounded-lg border border-gray-300 bg-slate-50 p-3 font-mono text-xs"
          />
        )}
        {q.type === "fill" && <FillTemplate template={q.template} blanks={q.blanks} />}
        {q.type === "short" && (
          <>
            <textarea
              disabled
              rows={4}
              placeholder="นักศึกษาพิมพ์คำตอบที่นี่"
              className="w-full rounded-lg border border-gray-300 bg-slate-50 p-3 text-sm"
            />
            {q.maxChars && <p className="mt-1 text-right text-xs text-slate-400">ไม่เกิน {q.maxChars} ตัวอักษร</p>}
          </>
        )}
      </div>

      {showKey && <AnswerKey question={q} variant={variant} />}
    </li>
  )
}

const PLACEHOLDER = /\[\[([^\]]+)\]\]/g

function FillTemplate({ template, blanks }: { template: string; blanks: FillBlank[] }) {
  const parts: ReactNode[] = []
  let last = 0
  for (const m of template.matchAll(PLACEHOLDER)) {
    parts.push(template.slice(last, m.index))
    const blank = blanks.find((b) => b.id === m[1].trim())
    parts.push(
      blank?.kind === "select" ? (
        <select key={m.index} disabled className="mx-1 rounded border border-gray-300 bg-slate-50 px-1 py-0.5 text-xs">
          <option>— เลือก —</option>
          {blank.options.map((o) => (
            <option key={o}>{o}</option>
          ))}
        </select>
      ) : (
        <input key={m.index} disabled className="mx-1 w-28 rounded border border-gray-300 bg-slate-50 px-1 py-0.5 font-mono text-xs" />
      )
    )
    last = (m.index ?? 0) + m[0].length
  }
  parts.push(template.slice(last))
  return <p className="whitespace-pre-line text-sm leading-8 text-slate-700">{parts}</p>
}

function AnswerKey({ question: q, variant }: { question: GradedQuestion; variant?: TraceVariant }) {
  return (
    <div className="mt-3 flex flex-col gap-2 border-t border-gray-100 pt-3 text-xs text-slate-600">
      {q.type === "trace" && variant && (
        <div>
          <span className="font-medium">ผลลัพธ์ที่ถูก (variant {variant.id}) · </span>
          <span>
            {q.scoring.mode === "exact" ? "ต้องตรงทั้งหมด" : `ให้คะแนนบางส่วน (floor ${q.scoring.floor}, ปัด ${q.scoring.round})`}
          </span>
          <pre className="mt-1 overflow-x-auto rounded-lg bg-green-50 p-2 font-mono text-green-800">{variant.expected}</pre>
        </div>
      )}
      {q.type === "mcq" && q.verify && (
        <p>
          <span className="font-medium">verify: </span>
          {"stdout" in q.verify
            ? "ผลลัพธ์ตรงกับที่ระบุ"
            : q.verify.compile === "ok"
              ? "ต้อง compile ผ่าน"
              : `ต้อง compile ไม่ผ่าน และ error มี "${q.verify.errorContains}"`}
        </p>
      )}
      {q.type === "fill" && (
        <ul className="list-disc pl-5">
          {q.blanks.map((b) => (
            <li key={b.id}>
              <span className="font-mono">[[{b.id}]]</span> = {b.answers.join(" หรือ ")} ({b.points} คะแนน
              {b.ignoreSpaces ? ", ไม่สนช่องว่าง" : ""})
            </li>
          ))}
        </ul>
      )}
      {q.type === "short" && (
        <>
          <ul className="list-disc pl-5">
            {q.rubric.map((r) => (
              <li key={r.id}>
                {r.text}
                {!q.notScored && ` (${r.points} คะแนน)`}
              </li>
            ))}
          </ul>
          {q.sample && (
            <p>
              <span className="font-medium">ตัวอย่างคำตอบ: </span>
              {q.sample}
            </p>
          )}
        </>
      )}
      {q.feedback && (
        <p>
          <span className="font-medium">คำอธิบาย: </span>
          {q.feedback}
        </p>
      )}
    </div>
  )
}
