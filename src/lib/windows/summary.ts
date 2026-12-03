// The one summary line a schedule card shows per Group × round (#190) — the
// Pre/Post-test Round Windows, the Quiz Sitting Windows and the Lab Windows all
// read it, so the three cards look and act alike. Pure and client-safe.
import type { LabWindowState } from "@/lib/labs/windows"

/** A window's state — the Lab Window's, whose `late` the other two never reach. */
export type SummaryState = LabWindowState

/** One window as a card holds it: its state and its times in order (open, [due,] close). */
export interface SummarySlot {
  state: SummaryState
  times: readonly (string | null)[]
}

/** The button a summary line offers without opening the editor. */
export type QuickAction = "open-now" | "close-now" | null

export interface WindowSummary {
  state: SummaryState
  /** The times as `format` writes them (`lib/time/format.ts#formatTimes`); NOT_SCHEDULED when none is set. */
  range: string
  quickAction: QuickAction
}

export const NOT_SCHEDULED = "ยังไม่ตั้งเวลา"

/**
 * What a schedule line shows. A manager gets "open now" on a window not yet open
 * and "close now" on one taking answers (open or late); a closed window reopens
 * by editing its times — or, with `reopenClosed` (the Quiz Sitting Window, #191),
 * by "open now" too. A read-only viewer gets no quick action.
 */
export function windowSummary(
  { state, times }: SummarySlot,
  canManage: boolean,
  format: (times: readonly (string | null)[]) => string,
  { reopenClosed = false }: { reopenClosed?: boolean } = {}
): WindowSummary {
  return {
    state,
    range: times.some(Boolean) ? format(times) : NOT_SCHEDULED,
    quickAction: !canManage
      ? null
      : state === "not-open" || (state === "closed" && reopenClosed)
        ? "open-now"
        : state === "open" || state === "late"
          ? "close-now"
          : null,
  }
}
