import { FaCheck, FaTimes } from "react-icons/fa"
import type { ResultQuestion, StudentResult } from "@/lib/graded-quizzes/student-view"
import type { TraceLine } from "@/lib/graded-quizzes/scoring"

const LINE_STYLE: Record<TraceLine["status"], { mark: string; className: string }> = {
  match: { mark: " ", className: "text-slate-700" },
  missing: { mark: "−", className: "bg-amber-50 text-amber-800" },
  extra: { mark: "+", className: "bg-red-50 text-red-700 line-through" },
}

/**
 * One graded attempt (#140) — the total, then per question the score, the
 * answer given, the key and the feedback. Renders only what the server's
 * `resultFor` sent: a Student gets it after Result Release, staff any time.
 */
export function GradedQuizResult({ result }: { result: StudentResult }) {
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
            <ResultCard key={q.id} q={q} no={++no} />
          ))}
        </div>
      ))}
    </div>
  )
}

function ResultCard({ q, no }: { q: ResultQuestion; no: number }) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-5">
      <div className="flex items-start justify-between gap-3">
        <p className="whitespace-pre-line text-sm text-slate-700">
          <span className="mr-2 font-semibold">{no}.</span>
          {q.prompt}
        </p>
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
    return (
      <div>
        <p className="mb-1 text-xs text-slate-500">
          เทียบกับผลลัพธ์ที่ถูก ·{" "}
          <span className="text-amber-800">− บรรทัดที่ขาด</span> ·{" "}
          <span className="text-red-700">+ บรรทัดที่เกิน</span>
        </p>
        <pre className="overflow-x-auto rounded-lg border border-gray-200 p-2 font-mono text-xs">
          {q.key.diff.length === 0 ? (
            <span className="text-slate-400">(ไม่ได้ตอบ)</span>
          ) : (
            q.key.diff.map((l, i) => (
              <div key={i} className={LINE_STYLE[l.status].className}>
                {LINE_STYLE[l.status].mark} {l.text}
              </div>
            ))
          )}
        </pre>
      </div>
    )
  }
  const text = typeof q.answer === "string" ? q.answer : ""
  return text ? (
    <p className="whitespace-pre-wrap rounded-lg border border-gray-200 p-3 text-slate-700">{text}</p>
  ) : (
    <p className="text-slate-400">(ไม่ได้ตอบ)</p>
  )
}
