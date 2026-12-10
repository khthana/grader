import { describe, expect, it } from "vitest"
import { resubmitHints } from "./resubmit"

describe("resubmitHints (#222)", () => {
  it("tells a Student they may resubmit while the window is open or late", () => {
    for (const window of ["open", "late"] as const) {
      expect(resubmitHints({ staff: false, window, score: null, max: 10 }).notice).toBe(true)
    }
  })

  it("says nothing once the window is closed", () => {
    expect(resubmitHints({ staff: false, window: "closed", score: 3, max: 10 })).toEqual({
      notice: false,
      onScore: false,
    })
  })

  it("says nothing to staff", () => {
    expect(resubmitHints({ staff: true, window: "open", score: 3, max: 10 })).toEqual({
      notice: false,
      onScore: false,
    })
  })

  it("marks the score box only below full marks", () => {
    expect(resubmitHints({ staff: false, window: "open", score: 3, max: 10 }).onScore).toBe(true)
    expect(resubmitHints({ staff: false, window: "late", score: 3, max: 10 }).onScore).toBe(true)
    expect(resubmitHints({ staff: false, window: "open", score: 10, max: 10 }).onScore).toBe(false)
    expect(resubmitHints({ staff: false, window: "open", score: null, max: 10 }).onScore).toBe(false)
  })
})
