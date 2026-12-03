import { describe, expect, it } from "vitest"
import { fromLocalInput, toLocalInput } from "@/components/graded-quizzes/local-time"
import { editedTimes } from "./edited-times"

// A window opened with "now" stores seconds; the input shows minutes.
const OPENED_NOW = "2026-12-12T09:00:37.512Z"
const CLOSES = "2026-12-12T11:00:00.000Z"
const KEYS = ["opensAt", "closesAt"] as const

describe("editedTimes — only the times a draft really changes (#192)", () => {
  it("an untouched draft sends nothing, even when the stored time has seconds", () => {
    const stored = { opensAt: OPENED_NOW, closesAt: CLOSES }
    const draft = { opensAt: toLocalInput(OPENED_NOW), closesAt: toLocalInput(CLOSES) }
    expect(editedTimes(stored, draft, KEYS)).toEqual({})
  })

  it("sends a changed time, and a cleared one as null", () => {
    const stored = { opensAt: OPENED_NOW, closesAt: CLOSES }
    const later = toLocalInput("2026-12-12T12:00:00.000Z")
    expect(editedTimes(stored, { opensAt: toLocalInput(OPENED_NOW), closesAt: later }, KEYS)).toEqual({
      closesAt: fromLocalInput(later),
    })
    expect(editedTimes(stored, { opensAt: "", closesAt: toLocalInput(CLOSES) }, KEYS)).toEqual({ opensAt: null })
  })

  it("one draft applied to Groups with different times sends each only what differs", () => {
    const draft = { opensAt: toLocalInput(OPENED_NOW), closesAt: toLocalInput(CLOSES) }
    expect(editedTimes({ opensAt: OPENED_NOW, closesAt: null }, draft, KEYS)).toEqual({ closesAt: fromLocalInput(draft.closesAt) })
    expect(editedTimes({ opensAt: null, closesAt: null }, draft, KEYS)).toEqual({
      opensAt: fromLocalInput(draft.opensAt),
      closesAt: fromLocalInput(draft.closesAt),
    })
  })
})
