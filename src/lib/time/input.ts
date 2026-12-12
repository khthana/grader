// The date + 24-hour time a schedule form edits (#202), held as one draft
// string "YYYY-MM-DDTHH:MM" in Bangkok time — the course's, whatever the
// browser's zone, the same zone `format.ts` shows (Bangkok has no daylight
// saving, so it is always UTC+7). The
// time part is what the teacher typed, so it may be malformed until saved:
// `timeDraftError` says why, and `fromTimeDraft` refuses it. Pure.

const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000
const TIME = /^([01]?\d|2[0-3])[:.]([0-5]\d)$/
const DATE = /^\d{4}-\d{2}-\d{2}$/

/** An instant → the form's draft in Bangkok time; "" for none. Takes the `Date` pg reads a TIMESTAMPTZ as. */
export function toTimeDraft(instant: string | Date | null | undefined): string {
  if (!instant) return ""
  return new Date(new Date(instant).getTime() + BANGKOK_OFFSET_MS).toISOString().slice(0, 16)
}

/** The two inputs of one field. */
export function splitTimeDraft(draft: string): { date: string; time: string } {
  const at = draft.indexOf("T")
  return at < 0 ? { date: draft, time: "" } : { date: draft.slice(0, at), time: draft.slice(at + 1) }
}

export const joinTimeDraft = (date: string, time: string): string => (date || time ? `${date}T${time}` : "")

/** What is wrong with a field, in Thai — null when it is a time or empty. */
export function timeDraftError(draft: string): string | null {
  const { date, time } = splitTimeDraft(draft)
  const t = time.trim()
  if (!date && !t) return null
  if (!t) return "ใส่เวลาด้วย"
  if (!TIME.test(t)) return "เวลาต้องเป็นแบบ 24 ชั่วโมง เช่น 18:30"
  if (!DATE.test(date)) return "ใส่วันที่ด้วย"
  if (!isCalendarDate(date)) return "ไม่มีวันที่นี้ในปฏิทิน"
  return null
}

/** "2026-02-31" is not a day; Date would roll it into March. */
function isCalendarDate(date: string): boolean {
  const [y, m, d] = date.split("-").map(Number)
  const at = new Date(Date.UTC(y, m - 1, d))
  return at.getUTCFullYear() === y && at.getUTCMonth() === m - 1 && at.getUTCDate() === d
}

// The date part as three pickers — day, month, and the พ.ศ. year (#229): a
// browser's own date input shows the machine's locale (17/12/2026), never Thai.
// A partly picked date stays in the draft ("2026--17"), so `timeDraftError`
// says "ใส่วันที่ด้วย" until all three are picked.

const BUDDHIST_ERA_OFFSET = 543

export interface DateParts {
  /** "1"–"31", or "" */
  day: string
  /** "1"–"12", or "" */
  month: string
  /** The พ.ศ. year, "2569", or "" */
  year: string
}

const unpad = (part: string | undefined) => (part ? String(Number(part)) : "")

/** A draft's date as its three pickers. */
export function splitDateDraft(date: string): DateParts {
  if (!date) return { day: "", month: "", year: "" }
  const [y, m, d] = date.split("-")
  return { day: unpad(d), month: unpad(m), year: y ? String(Number(y) + BUDDHIST_ERA_OFFSET) : "" }
}

/** The three pickers back to the draft's CE date; "" when none is picked. */
export function joinDateDraft({ day, month, year }: DateParts): string {
  if (!day && !month && !year) return ""
  const y = year ? String(Number(year) - BUDDHIST_ERA_OFFSET) : ""
  return `${y}-${month.padStart(month ? 2 : 0, "0")}-${day.padStart(day ? 2 : 0, "0")}`
}

/** The พ.ศ. years a picker offers: Bangkok's last year to two years ahead, and the picked one. */
export function thaiYearOptions(now: Date, picked: string): string[] {
  const current = new Date(now.getTime() + BANGKOK_OFFSET_MS).getUTCFullYear() + BUDDHIST_ERA_OFFSET
  const years = new Set([current - 1, current, current + 1, current + 2].map(String))
  if (picked) years.add(picked)
  return [...years].sort()
}

/** Whether every draft of a form can be saved. */
export const timeDraftsValid = (drafts: readonly string[]) => drafts.every((d) => timeDraftError(d) === null)

/** The draft → ISO, or null when empty. Throws on a malformed draft — a form checks `timeDraftError` first. */
export function fromTimeDraft(draft: string): string | null {
  const { date, time } = splitTimeDraft(draft)
  if (!date && !time.trim()) return null
  const error = timeDraftError(draft)
  if (error) throw new Error(error)
  const [, h, m] = TIME.exec(time.trim())!
  return new Date(Date.parse(`${date}T${h.padStart(2, "0")}:${m}:00Z`) - BANGKOK_OFFSET_MS).toISOString()
}
