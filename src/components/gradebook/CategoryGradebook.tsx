"use client"

// A Category Score section of the Gradebook — Graded Quizzes (#146) or Labs
// (#163): a column per released item (the effective total) and the Category
// Score. Read-only. An item still waiting for review (short answers, a Lab's
// manual items) says so under its score, and that row's Category Score is
// marked not final (#148). The words per kind are `category-text.ts`.
import { scoreTier, type ScoreTier } from "@/lib/gradebook/display"
import { categoryHeader } from "@/lib/graded-quizzes/category"
import { fullName } from "@/lib/users/name"
import { isCategoryFinal, type GradedQuizSection } from "@/lib/graded-quizzes/scores"
import { NOT_FINAL_LABEL, pendingLabel } from "@/lib/graded-quizzes/labels"
import { CATEGORY_TEXT, type CategoryKind } from "@/lib/gradebook/category-text"

const TIER_TEXT: Record<Exclude<ScoreTier, "empty">, string> = {
  hi: "text-green-700",
  mid: "text-yellow-700",
  lo: "text-red-600",
}

export function CategoryGradebook({ kind, section }: { kind: CategoryKind; section: GradedQuizSection }) {
  const { quizzes, students, settings } = section
  const text = CATEGORY_TEXT[kind]
  return (
    <section className="flex flex-col gap-2 font-thai">
      <h2 className="text-lg font-semibold text-primary">{text.heading}</h2>
      {quizzes.length === 0 ? (
        <p className="rounded-xl border border-gray-200 bg-white py-10 text-center text-sm text-slate-400">
          {text.empty}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-100 text-xs font-semibold text-slate-500">
              <tr>
                <th className="sticky left-0 z-20 w-12 bg-slate-100 px-3 py-2 text-center">#</th>
                <th className="sticky left-12 z-20 w-52 bg-slate-100 px-5 py-2 text-left">รหัส / ชื่อ</th>
                {quizzes.map((q) => (
                  <th key={q.id} className="border-l border-slate-200 px-3 py-2 text-center whitespace-nowrap" title={q.title}>
                    {q.title}
                    <br />
                    <span className="font-normal text-slate-400">
                      {q.weekNo !== null && `สัปดาห์ ${q.weekNo} · `}/{q.max}
                    </span>
                  </th>
                ))}
                <th className="border-l border-slate-200 bg-blue-50 px-4 py-2 text-right text-primary whitespace-nowrap">
                  {categoryHeader(settings)}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {students.map((s, idx) => (
                <tr key={s.userId} className="group hover:bg-slate-50">
                  <td className="sticky left-0 z-10 w-12 bg-white px-3 py-3 text-center text-slate-400 group-hover:bg-slate-50">
                    {idx + 1}
                  </td>
                  <td className="sticky left-12 z-10 w-52 bg-white px-5 py-3 group-hover:bg-slate-50">
                    <p className="font-medium text-slate-700">{fullName(s)}</p>
                    <p className="font-mono text-xs text-slate-400">{s.idCode ?? "–"}</p>
                  </td>
                  {quizzes.map((q) => {
                    const score = s.scores[q.id]
                    const tier = scoreTier(score, q.max)
                    const pending = s.pending[q.id]
                    return (
                      <td key={q.id} className="border-l border-slate-100 px-3 py-3 text-center font-mono">
                        {tier === "empty" ? <span className="text-slate-300">–</span> : <span className={TIER_TEXT[tier]}>{score}</span>}
                        {pending > 0 && (
                          <span className="block font-thai text-xs whitespace-nowrap text-amber-600">+ {pendingLabel(pending)}</span>
                        )}
                      </td>
                    )
                  })}
                  <td className="border-l border-slate-200 bg-blue-50/40 px-4 py-3 text-right font-semibold text-primary">
                    {s.category}
                    {!isCategoryFinal(s) && (
                      <span className="block text-xs font-normal whitespace-nowrap text-amber-600">{NOT_FINAL_LABEL}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-slate-400">
        {text.missingRule} · ตัด {settings.dropLowest} ครั้งที่ร้อยละต่ำสุด แล้วแปลงคะแนนดิบที่เหลือเป็น {settings.scaleTo} คะแนน · นับเฉพาะชุดที่ประกาศผลแล้ว · {text.waiting}นับเป็น 0 จนกว่าจะตรวจ
      </p>
    </section>
  )
}
