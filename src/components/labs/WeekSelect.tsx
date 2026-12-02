// Used only by client components (it takes an onChange); no "use client" so pages can call weekOptions.
export interface WeekOption {
  id: number
  weekNo: number
  topic: string
}

/** A course's Weeks as select options, from what listWeeks gives. */
export const weekOptions = (weeks: WeekOption[]): WeekOption[] =>
  weeks.map((w) => ({ id: w.id, weekNo: w.weekNo, topic: w.topic }))

/** A Lab's optional Week label: "ไม่ระบุ" = null. */
export function WeekSelect({
  weeks,
  value,
  onChange,
}: {
  weeks: WeekOption[]
  value: number | null
  onChange: (weekId: number | null) => void
}) {
  return (
    <label className="flex items-center gap-2 text-sm text-slate-600">
      สัปดาห์
      <select
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}
        className="rounded-lg border border-gray-300 px-2 py-1"
      >
        <option value="">ไม่ระบุ</option>
        {weeks.map((w) => (
          <option key={w.id} value={w.id}>
            สัปดาห์ที่ {w.weekNo}
            {w.topic ? ` · ${w.topic}` : ""}
          </option>
        ))}
      </select>
    </label>
  )
}
