"use client"

import { formatInstantWithYear } from "@/lib/time/format"
import { fromTimeDraft, joinTimeDraft, splitTimeDraft, timeDraftError } from "@/lib/time/input"

// One date-time of a schedule form (#202): the browser's date picker, a
// 24-hour time typed as 18:30, and a readout that always names the year
// ("= พฤ. 3 ธ.ค. 2569 18:30") or what is wrong with it. Bangkok time, whatever
// the browser's zone. The draft is `lib/time/input.ts`'s.

export function DateTimeField({
  label,
  value,
  onChange,
  inputClass,
}: {
  label: string
  value: string
  onChange: (draft: string) => void
  inputClass: string
}) {
  const { date, time } = splitTimeDraft(value)
  const error = timeDraftError(value)
  const at = error ? null : fromTimeDraft(value)
  return (
    <span className="inline-flex flex-col gap-0.5">
      <span className="flex items-center gap-1">
        <input
          type="date"
          aria-label={`${label} วันที่`}
          title={label}
          value={date}
          onChange={(e) => onChange(joinTimeDraft(e.target.value, time))}
          className={inputClass}
        />
        <input
          type="text"
          inputMode="numeric"
          aria-label={`${label} เวลา`}
          aria-invalid={error ? true : undefined}
          placeholder="18:30"
          maxLength={5}
          value={time}
          onChange={(e) => onChange(joinTimeDraft(date, e.target.value))}
          className={`${inputClass} w-16 ${error ? "border-red-400" : ""}`}
        />
      </span>
      {error ? (
        <span className="text-[11px] text-red-600">{error}</span>
      ) : (
        at && <span className="text-[11px] text-slate-500">= {formatInstantWithYear(at)}</span>
      )}
    </span>
  )
}
