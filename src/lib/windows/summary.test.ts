import { describe, expect, it } from "vitest"
import { NOT_SCHEDULED, windowSummary, type SummarySlot } from "./summary"

// A fixed formatter keeps the test free of the machine's time zone and locale.
const fmt = (times: readonly (string | null)[]) => times.map((t) => (t ? `<${t.slice(5, 16)}>` : "—")).join(" – ")
const OPENS = "2026-12-12T09:00:00.000Z"
const DUE = "2026-12-12T10:00:00.000Z"
const CLOSES = "2026-12-12T11:00:00.000Z"

describe("windowSummary — one line of a schedule card (#190)", () => {
  it.each<[string, SummarySlot, boolean, ReturnType<typeof windowSummary>]>([
    [
      "not yet open, manager: open now",
      { state: "not-open", times: [OPENS, CLOSES] },
      true,
      { state: "not-open", range: "<12-12T09:00> – <12-12T11:00>", quickAction: "open-now" },
    ],
    [
      "open, manager: close now",
      { state: "open", times: [OPENS, CLOSES] },
      true,
      { state: "open", range: "<12-12T09:00> – <12-12T11:00>", quickAction: "close-now" },
    ],
    [
      "closed: no quick action (reopening is an edit)",
      { state: "closed", times: [OPENS, CLOSES] },
      true,
      { state: "closed", range: "<12-12T09:00> – <12-12T11:00>", quickAction: null },
    ],
    [
      "never set: not scheduled",
      { state: "not-open", times: [null, null] },
      true,
      { state: "not-open", range: NOT_SCHEDULED, quickAction: "open-now" },
    ],
    [
      "open with no close set",
      { state: "open", times: [OPENS, null] },
      true,
      { state: "open", range: "<12-12T09:00> – —", quickAction: "close-now" },
    ],
    [
      "read-only viewer (a TA): never a quick action",
      { state: "open", times: [OPENS, CLOSES] },
      false,
      { state: "open", range: "<12-12T09:00> – <12-12T11:00>", quickAction: null },
    ],
    [
      "read-only viewer, not yet open: no open now",
      { state: "not-open", times: [OPENS, CLOSES] },
      false,
      { state: "not-open", range: "<12-12T09:00> – <12-12T11:00>", quickAction: null },
    ],
    [
      "read-only viewer, closed",
      { state: "closed", times: [OPENS, CLOSES] },
      false,
      { state: "closed", range: "<12-12T09:00> – <12-12T11:00>", quickAction: null },
    ],
  ])("%s", (_, slot, canManage, expected) => {
    expect(windowSummary(slot, canManage, fmt)).toEqual(expected)
  })

  it("a Quiz Sitting Window reopens: closed offers open now to a manager only", () => {
    const closed: SummarySlot = { state: "closed", times: [OPENS, CLOSES] }
    expect(windowSummary(closed, true, fmt, { reopenClosed: true }).quickAction).toBe("open-now")
    expect(windowSummary(closed, false, fmt, { reopenClosed: true }).quickAction).toBeNull()
    expect(windowSummary({ state: "open", times: [OPENS, null] }, true, fmt, { reopenClosed: true }).quickAction).toBe(
      "close-now"
    )
  })

  it("a Lab Window shows its Due Date between open and close, and late closes now", () => {
    const lab: SummarySlot = { state: "late", times: [OPENS, DUE, CLOSES] }
    expect(windowSummary(lab, true, fmt)).toEqual({
      state: "late",
      range: "<12-12T09:00> – <12-12T10:00> – <12-12T11:00>",
      quickAction: "close-now",
    })
    expect(windowSummary(lab, false, fmt).quickAction).toBeNull()
    expect(windowSummary({ state: "not-open", times: [null, null, null] }, true, fmt).range).toBe(NOT_SCHEDULED)
  })
})
