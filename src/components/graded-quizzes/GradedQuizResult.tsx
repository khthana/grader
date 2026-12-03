import type { ReactNode } from "react"
import { FaCheck, FaTimes } from "react-icons/fa"
import type { ResultQuestion, StudentResult } from "@/lib/graded-quizzes/student-view"
import { TraceDiff } from "./TraceDiff"

/**
 * One graded attempt (#140) — the total, then per question the score, the
 * answer given, the key and the feedback. Renders only what the server's
 * `resultFor` sent: a Student gets it after Result Release, staff any time.
 * `tools` adds staff controls under a question (the override form — #144).
 */
export function GradedQuizResult({ result, tools }: { result: StudentResult; tools?: (q: ResultQuestion) => ReactNode }) {
  let no = 0
  return (
    <div className="flex flex-col gap-4 font-thai">
      <div className="rounded-xl border border-gray-200 bg-white p-5 text-center">
        <p className="text-sm text-slate-500">คะแนนรวม</p>
        <p className="mt-1 text-3xl font-semibold text-primary tabular-nums">
          {result.earned} <span className="text-lg text-slate-400">/ {result.max}</span>
        </p>
        {result.pending > 0 && (
          <p className="mt-1 text-sm text-amber-700">รอผู้สอนตรวจข้อตอบสั้นอีก {result.pending} ข้อ — คะแนนรวมยังไม่รวมข้อเหล่านี้</p>
        )}
      </div>
      {result.sections.map((s) => (
        <div key={s.id} className="flex flex-col gap-3">
          {s.title && <h3 className="text-sm font-semibold text-slate-600">{s.title}</h3>}
          {s.questions.map((q) => (
            <ResultCard key={q.id} q={q} no={++no} tools={tools?.(q)} />
          ))}
        </div>
      ))}
    </div>
  )
}

/** An Exit Ticket's short answer (#195): no score at all, shown with the sample answer. */
const isNotScored = (q: ResultQuestion) => q.key.type === "short" && q.key.notScored === true

function ResultCard({ q, no, tools }: { q: ResultQuestion; no: number; tools?: ReactNode }) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-5">
      <div className="flex items-start justify-between gap-3">
        <p className="whitespace-pre-line text-sm text-slate-700">
          <span className="mr-2 font-semibold">{no}.</span>
          {q.prompt}
        </p>
        {isNotScored(q) ? (
          <span className="shrink-0 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
            ไม่คิดคะแนน
          </span>
        ) : (
          <span
            className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium tabular-nums ${
              q.earned === null
                ? "bg-amber-100 text-amber-800"
                : q.earned === q.points
                  ? "bg-green-100 text-green-800"
                  : "bg-slate-100 text-slate-700"
            }`}
          >
            {q.earned === null ? "รอตรวจ" : q.earned} / {q.points}
          </span>
        )}
      </div>
      {q.code && (
        <pre className="mt-3 overflow-x-auto rounded-lg bg-slate-900 p-3 font-mono text-xs text-slate-100">{q.code}</pre>
      )}
      <div className="mt-3 text-sm">
        <Answer q={q} />
      </div>
      {q.feedback && (
        <p className="mt-3 whitespace-pre-line rounded-lg bg-blue-50 p-3 text-sm text-slate-700">{q.feedback}</p>
      )}
      {q.overridden && (
        <p className="mt-3 rounded-lg bg-amber-50 p-2 text-xs text-amber-800">
          ผู้สอนปรับคะแนนข้อนี้
          {q.staffScore?.override &&
            ` — คะแนนอัตโนมัติ ${q.staffScore.auto ?? "-"} · ${q.staffScore.override.by ?? ""} เหตุผล: ${q.staffScore.override.reason}`}
        </p>
      )}
      {tools}
    </div>
  )
}

function Answer({ q }: { q: ResultQuestion }) {
  if (q.type === "mcq" && q.key.type === "mcq") {
    const correctId = q.key.correctChoiceId
    return (
      <ul className="flex flex-col gap-1.5">
        {q.choices.map((c) => {
          const correct = c.id === correctId
          const picked = c.id === q.answer
          return (
            <li
              key={c.id}
              className={`flex items-start gap-2 rounded-lg border px-3 py-1.5 ${
                correct
                  ? "border-green-200 bg-green-50 text-green-800"
                  : picked
                    ? "border-red-200 bg-red-50 text-red-700"
                    : "border-gray-200 text-slate-600"
              }`}
            >
              <span className="font-medium">{c.letter}.</span>
              <span className="flex-1 whitespace-pre-wrap">{c.text}</span>
              {picked && <span className="shrink-0 text-xs">ที่เลือก</span>}
              {correct && <FaCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-green-600" />}
            </li>
          )
        })}
      </ul>
    )
  }
  if (q.type === "fill" && q.key.type === "fill") {
    const given = typeof q.answer === "object" && q.answer !== null ? q.answer : {}
    return (
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-gray-200 text-left text-slate-500">
            <th className="py-1.5 pr-3 font-medium">ช่อง</th>
            <th className="px-3 py-1.5 font-medium">คำตอบ</th>
            <th className="px-3 py-1.5 font-medium">คำตอบที่ยอมรับ</th>
          </tr>
        </thead>
        <tbody>
          {q.key.blanks.map((b) => (
            <tr key={b.id} className="border-b border-gray-100 last:border-0">
              <td className="py-1.5 pr-3 font-mono text-xs text-slate-500">{b.id}</td>
              <td className="px-3 py-1.5">
                <span className={`inline-flex items-center gap-1.5 font-mono ${b.correct ? "text-green-700" : "text-red-700"}`}>
                  {b.correct ? <FaCheck className="h-3 w-3" /> : <FaTimes className="h-3 w-3" />}
                  {given[b.id] || <span className="text-slate-400">(ว่าง)</span>}
                </span>
              </td>
              <td className="px-3 py-1.5 font-mono text-slate-700">{b.accepted.join(" หรือ ")}</td>
            </tr>
          ))}
        </tbody>
      </table>
    )
  }
  if (q.type === "trace" && q.key.type === "trace") {
    return <TraceDiff diff={q.key.diff} legend="เทียบกับผลลัพธ์ที่ถูก" empty="(ไม่ได้ตอบ)" />
  }
  const text = typeof q.answer === "string" ? q.answer : ""
  return (
    <div className="flex flex-col gap-2">
      {text ? (
        <p className="whitespace-pre-wrap rounded-lg border border-gray-200 p-3 text-slate-700">{text}</p>
      ) : (
        <p className="text-slate-400">(ไม่ได้ตอบ)</p>
      )}
      {q.key.type === "short" && q.key.reviewed && <ShortReview review={q.key} />}
      {isNotScored(q) && q.key.type === "short" && q.key.sample && (
        <div className="rounded-lg bg-slate-50 p-3">
          <p className="text-xs font-medium text-slate-500">แนวคำตอบ</p>
          <p className="mt-1 whitespace-pre-wrap text-slate-700">{q.key.sample}</p>
        </div>
      )}
    </div>
  )
}

/** The rubric a short answer earned and the reviewer's comment (#142). */
function ShortReview({ review }: { review: Extract<ResultQuestion["key"], { type: "short" }> }) {
  return (
    <>
      <ul className="flex flex-col gap-1">
        {review.rubric.map((r) => (
          <li key={r.id} className={`flex items-start gap-2 ${r.earned ? "text-green-700" : "text-slate-400"}`}>
            {r.earned ? <FaCheck className="mt-1 h-3 w-3 shrink-0" /> : <FaTimes className="mt-1 h-3 w-3 shrink-0" />}
            <span className="flex-1">{r.text}</span>
            <span className="shrink-0 text-xs">{r.points} คะแนน</span>
          </li>
        ))}
      </ul>
      {review.adjusted && <p className="text-xs text-slate-500">ผู้ตรวจปรับคะแนนข้อนี้ต่างจากผลรวม rubric</p>}
      {review.comment && (
        <p className="whitespace-pre-wrap rounded-lg bg-amber-50 p-3 text-slate-700">
          <span className="font-medium">ความเห็นจากผู้ตรวจ:</span> {review.comment}
        </p>
      )}
    </>
  )
}
