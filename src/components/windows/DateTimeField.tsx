"use client"

import { formatInstantWithYear } from "@/lib/time/format"
import {
  fromTimeDraft,
  joinDateDraft,
  joinTimeDraft,
  splitDateDraft,
  splitTimeDraft,
  thaiYearOptions,
  timeDraftError,
  type DateParts,
} from "@/lib/time/input"

const THAI_MONTHS = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."]
const DAYS = Array.from({ length: 31 }, (_, i) => String(i + 1))

// One date-time of a schedule form (#202): day / month / พ.ศ. year pickers
// (a browser's date input shows 17/12/2026, never Thai), a 24-hour time
// typed as 18:30, and a readout that always names the year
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
  const parts = splitDateDraft(date)
  const pick = (patch: Partial<DateParts>) => onChange(joinTimeDraft(joinDateDraft({ ...parts, ...patch }), time))
  const error = timeDraftError(value)
  const at = error ? null : fromTimeDraft(value)
  return (
    <span className="inline-flex flex-col gap-0.5">
      <span className="flex flex-wrap items-center gap-1">
        <select
          aria-label={`${label} วันที่`}
          title={label}
          value={parts.day}
          onChange={(e) => pick({ day: e.target.value })}
          className={`${inputClass} w-16`}
        >
          <option value="">วัน</option>
          {DAYS.map((d) => (
            <option key={d} value={d}>{d}</option>
          ))}
        </select>
        <select
          aria-label={`${label} เดือน`}
          value={parts.month}
          onChange={(e) => pick({ month: e.target.value })}
          className={`${inputClass} w-20`}
        >
          <option value="">เดือน</option>
          {THAI_MONTHS.map((m, i) => (
            <option key={m} value={String(i + 1)}>{m}</option>
          ))}
        </select>
        <select
          aria-label={`${label} ปี พ.ศ.`}
          value={parts.year}
          onChange={(e) => pick({ year: e.target.value })}
          className={`${inputClass} w-20`}
        >
          <option value="">ปี</option>
          {thaiYearOptions(new Date(), parts.year).map((y) => (
            <option key={y} value={y}>{y}</option>
          ))}
        </select>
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
        {value && (
          <button
            type="button"
            onClick={() => onChange("")}
            title={`ล้าง${label}`}
            aria-label={`ล้าง${label}`}
            className="px-1 text-sm text-slate-400 hover:text-red-500 disabled:hidden"
          >
            ×
          </button>
        )}
      </span>
      {error ? (
        <span className="text-[11px] text-red-600">{error}</span>
      ) : (
        at && <span className="text-[11px] text-slate-500">= {formatInstantWithYear(at)}</span>
      )}
    </span>
  )
}
