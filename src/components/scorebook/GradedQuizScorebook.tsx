// A Student's Graded Quiz section of their Scorebook (#146): each released
// Graded Quiz with their score, and their Category Score. Unreleased Quizzes
// never reach it (`scores.ts`). Server-rendered, read-only.
import { categoryHeader } from "@/lib/graded-quizzes/category"
import type { GradedQuizSection } from "@/lib/graded-quizzes/scores"

export function GradedQuizScorebook({ section }: { section: GradedQuizSection }) {
  const { quizzes, settings } = section
  const me = section.students[0]
  return (
    <section className="flex flex-col gap-3 font-thai">
      <h2 className="text-lg font-semibold text-primary">แบบทดสอบย่อย</h2>
      <div className="flex items-center gap-4 rounded-xl border border-gray-200 bg-white p-5">
        <p className="text-3xl font-bold text-primary">
          {me?.category ?? 0} <span className="text-lg font-normal text-slate-400">/ {settings.scaleTo} คะแนน</span>
        </p>
        <p className="text-sm text-slate-500">
          {categoryHeader(settings)} — ขาดสอบ = 0% · ตัดครั้งที่ร้อยละต่ำสุดก่อน
        </p>
      </div>
      <div className="overflow-hidden rounded-xl border border-gray-200 bg-white">
        <table className="w-full text-sm">
          <thead className="text-xs font-semibold uppercase tracking-wide text-slate-400">
            <tr>
              <th className="px-5 py-3 text-left">สัปดาห์</th>
              <th className="px-5 py-3 text-left">แบบทดสอบย่อย</th>
              <th className="px-5 py-3 text-right">คะแนนที่ได้</th>
              <th className="px-5 py-3 text-right">เต็ม</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {quizzes.length === 0 ? (
              <tr>
                <td colSpan={4} className="px-5 py-10 text-center text-slate-400">
                  ยังไม่มีแบบทดสอบย่อยที่ประกาศผล
                </td>
              </tr>
            ) : (
              quizzes.map((q) => {
                const score = me?.scores[q.id] ?? null
                return (
                  <tr key={q.id} className="hover:bg-slate-50">
                    <td className="px-5 py-4 font-mono text-slate-400">{q.weekNo ?? "–"}</td>
                    <td className="px-5 py-4 font-semibold text-slate-700">{q.title}</td>
                    <td className="px-5 py-4 text-right font-mono text-slate-700">
                      {score === null ? <span className="text-slate-400">ไม่ได้สอบ</span> : score}
                    </td>
                    <td className="px-5 py-4 text-right font-mono text-slate-500">{q.max}</td>
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </div>
    </section>
  )
}
