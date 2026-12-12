// The one way every schedule shows an instant (#201): Bangkok time — the
// course's, whatever the browser's or server's zone — with the weekday, 24-hour,
// and the พ.ศ. year only when it is not the current one. Pure; server and client.

const BANGKOK_PARTS = new Intl.DateTimeFormat("th-TH", {
  timeZone: "Asia/Bangkok",
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
})

interface InstantParts {
  /** "พฤ. 3 ธ.ค." */
  day: string
  /** The พ.ศ. year, "2569". */
  year: string
  /** "18:39" */
  time: string
}

function bangkokParts(instant: string | Date): InstantParts {
  const p = Object.fromEntries(BANGKOK_PARTS.formatToParts(new Date(instant)).map((x) => [x.type, x.value]))
  return { day: `${p.weekday} ${p.day} ${p.month}`, year: p.year, time: `${p.hour}:${p.minute}` }
}

/** The date part — and the year only when it is not the current one. */
const dateLabel = (p: InstantParts, currentYear: string) => (p.year === currentYear ? p.day : `${p.day} ${p.year}`)

/** "พฤ. 3 ธ.ค. 18:39"; another year's "จ. 4 ม.ค. 2570 09:00". */
export function formatInstant(instant: string | Date, now: Date = new Date()): string {
  const p = bangkokParts(instant)
  return `${dateLabel(p, bangkokParts(now).year)} ${p.time}`
}

/** An instant on today's Bangkok date as its time alone, "18:49"; any other as `formatInstant`. */
export function formatClock(instant: string | Date, now: Date = new Date()): string {
  const [p, today] = [bangkokParts(instant), bangkokParts(now)]
  return p.day === today.day && p.year === today.year ? p.time : formatInstant(instant, now)
}

/** "พฤ. 3 ธ.ค. 2569 18:39" — always with the year: a form's readout of what was picked (#202). */
export function formatInstantWithYear(instant: string | Date): string {
  const p = bangkokParts(instant)
  return `${p.day} ${p.year} ${p.time}`
}

/**
 * A window's times in order (open, [due,] close): an open–close on one day is one
 * date with two times, "พฤ. 3 ธ.ค. 18:39–18:49"; otherwise each time with its date,
 * joined by " – ", a time not set as "—".
 */
export function formatTimes(times: readonly (string | Date | null)[], now: Date = new Date()): string {
  const [first, second] = times
  if (times.length === 2 && first && second) {
    const [a, b] = [bangkokParts(first), bangkokParts(second)]
    if (a.day === b.day && a.year === b.year) return `${dateLabel(a, bangkokParts(now).year)} ${a.time}–${b.time}`
  }
  return times.map((t) => (t === null ? "—" : formatInstant(t, now))).join(" – ")
}

const CALENDAR_DATE = new Intl.DateTimeFormat("th-TH", {
  timeZone: "UTC",
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
})

/**
 * A form's picked date "YYYY-MM-DD" (no time, no zone) in Thai — "พฤ. 17 ธ.ค.
 * 2569" — shown over the browser's date picker, which reads 17/12/2026 in the
 * machine's locale. Null for none or a malformed date.
 */
export function formatCalendarDate(date: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  if (!m) return null
  const at = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
  const p = Object.fromEntries(CALENDAR_DATE.formatToParts(at).map((x) => [x.type, x.value]))
  return `${p.weekday} ${p.day} ${p.month} ${p.year}`
}
