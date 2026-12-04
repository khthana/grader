// The Problems list remembers its Week in the URL (`?week=<weekNo>`), so saving
// a Problem or going back from one lands on that Problem's Week, not Week 1.
// Pure and client-safe.

/** The Problems list opened on a Week; no Week → the list's default (Week 1). */
export function problemsListPath(coursePath: string, weekNo?: number | null): string {
  return weekNo ? `${coursePath}/problems?week=${weekNo}` : `${coursePath}/problems`
}

/** The `?week=` value as a Week number, or undefined when missing or not a positive whole number. */
export function parseWeekParam(value: string | undefined): number | undefined {
  if (!value || !/^\d+$/.test(value)) return undefined
  const n = Number(value)
  return n > 0 ? n : undefined
}
