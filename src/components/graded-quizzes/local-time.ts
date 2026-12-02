// The browser-local value a datetime-local input shows, and back — for every
// form with a date-time input (Problem deadlines, Quiz / Graded Quiz / Lab windows).

/**
 * An instant → the browser-local value a datetime-local input shows. Takes a
 * `Date` too: a `TIMESTAMPTZ` read by `pg` is one, whatever the record's type says.
 */
export function toLocalInput(instant: string | Date | null | undefined): string {
  if (!instant) return ""
  const d = new Date(instant)
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** A datetime-local value → ISO, or null when empty. */
export const fromLocalInput = (local: string): string | null => (local ? new Date(local).toISOString() : null)

export const formatInstant = (iso: string) => new Date(iso).toLocaleString("th-TH", { dateStyle: "medium", timeStyle: "short" })
