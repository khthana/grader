// The browser-local value a datetime-local input shows, and back — for the
// Graded Quiz window forms (Sitting Windows, Make-up Sittings).

/** ISO instant → the browser-local value a datetime-local input shows. */
export function toLocalInput(iso: string | null): string {
  if (!iso) return ""
  const d = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** A datetime-local value → ISO, or null when empty. */
export const fromLocalInput = (local: string): string | null => (local ? new Date(local).toISOString() : null)

export const formatInstant = (iso: string) => new Date(iso).toLocaleString("th-TH", { dateStyle: "medium", timeStyle: "short" })
