import type { UnitCheckReport } from "@/types"
import { unitFailureItem, unitFailureLine, unitFailureReason, unitPassedText } from "@/lib/grading/unit-text"

// A Unit Check report (#169): the Passing Run, then the first failing Test
// Item with its assert message, reason and line. The staff log (stdout +
// traceback) shows only when given — the Student View never sends it to a
// Student. Used by the student editor and by "รันเฉลย" (#170).
export function UnitCheckReportView({
  report: { items, passing, failure, log },
  logOpen = false,
}: {
  report: UnitCheckReport
  logOpen?: boolean
}) {
  const passedText = unitPassedText(passing, items)
  return (
    <div className="flex flex-col gap-2 text-sm">
      {passedText && (
        <div className="rounded-lg border border-green-200 bg-green-50 p-3 font-semibold text-green-800">
          {passedText}
        </div>
      )}
      {failure && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-800">
          <p className="font-semibold">
            {[unitFailureItem(failure), "ไม่ผ่าน ✗"].filter(Boolean).join(" ")}
            {items > 0 && <span className="ml-2 font-normal opacity-70">(ตรวจทั้งหมด {items} ข้อ)</span>}
          </p>
          {failure.message && <p className="mt-1 whitespace-pre-wrap">“{failure.message}”</p>}
          <p className="mt-1 whitespace-pre-wrap">{unitFailureReason(failure)}</p>
          {unitFailureLine(failure) && <p className="mt-1 text-xs opacity-80">({unitFailureLine(failure)})</p>}
        </div>
      )}
      {log && (
        <details open={logOpen} className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-slate-700">
          <summary className="cursor-pointer text-xs font-semibold">รายละเอียดสำหรับผู้สอน (stdout / traceback)</summary>
          <pre className="mt-2 overflow-x-auto whitespace-pre-wrap break-words font-mono text-xs">{log}</pre>
        </details>
      )}
    </div>
  )
}
