"use client"

import { useRef } from "react"
import { formatCalendarDate, formatInstantWithYear } from "@/lib/time/format"
import { fromTimeDraft, joinTimeDraft, splitTimeDraft, timeDraftError } from "@/lib/time/input"

// One date-time of a schedule form (#202): the browser's date picker, a
// 24-hour time typed as 18:30, and a readout that always names the year
// ("= พฤ. 3 ธ.ค. 2569 18:30") or what is wrong with it. Bangkok time, whatever
// the browser's zone. The draft is `lib/time/input.ts`'s.
//
// A browser's date input shows the machine's locale (17/12/2026), never Thai,
// so the picked date is shown in Thai on a button that opens that same picker
// (`showPicker`); the input itself stays out of sight.

type PickerInput = HTMLInputElement & { showPicker?: () => void }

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
  const picker = useRef<PickerInput>(null)
  const { date, time } = splitTimeDraft(value)
  const error = timeDraftError(value)
  const at = error ? null : fromTimeDraft(value)
  const openPicker = () => {
    const input = picker.current
    if (!input) return
    // showPicker throws without a user gesture or on an old browser — focus instead.
    try {
      if (input.showPicker) input.showPicker()
      else input.focus()
    } catch {
      input.focus()
    }
  }
  return (
    <span className="inline-flex flex-col gap-0.5">
      <span className="flex items-center gap-1">
        <span className="relative inline-flex">
          <button
            type="button"
            onClick={openPicker}
            aria-label={`${label} วันที่`}
            title={label}
            className={`${inputClass} min-w-[9.5rem] text-left ${date ? "" : "text-slate-400"}`}
          >
            {formatCalendarDate(date) ?? "เลือกวันที่"}
          </button>
          <input
            ref={picker}
            type="date"
            tabIndex={-1}
            aria-hidden
            value={date}
            onChange={(e) => onChange(joinTimeDraft(e.target.value, time))}
            className="pointer-events-none absolute inset-0 h-full w-full opacity-0"
          />
        </span>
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
