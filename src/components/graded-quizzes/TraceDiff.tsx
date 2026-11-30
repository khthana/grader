import type { TraceLine } from "@/lib/graded-quizzes/scoring"

const LINE_STYLE: Record<TraceLine["status"], { mark: string; className: string }> = {
  match: { mark: " ", className: "text-slate-700" },
  missing: { mark: "−", className: "bg-amber-50 text-amber-800" },
  extra: { mark: "+", className: "bg-red-50 text-red-700 line-through" },
}

/** Expected output lines against actual ones (`scoring.ts#lineDiff`) — a Student's trace answer or a verify run. */
export function TraceDiff({ diff, legend, empty }: { diff: TraceLine[]; legend: string; empty: string }) {
  return (
    <div>
      <p className="mb-1 text-xs text-slate-500">
        {legend} · <span className="text-amber-800">− บรรทัดที่ขาด</span> ·{" "}
        <span className="text-red-700">+ บรรทัดที่เกิน</span>
      </p>
      <pre className="overflow-x-auto rounded-lg border border-gray-200 p-2 font-mono text-xs">
        {diff.length === 0 ? (
          <span className="text-slate-400">{empty}</span>
        ) : (
          diff.map((l, i) => (
            <div key={i} className={LINE_STYLE[l.status].className}>
              {LINE_STYLE[l.status].mark} {l.text}
            </div>
          ))
        )}
      </pre>
    </div>
  )
}
