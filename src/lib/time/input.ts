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
