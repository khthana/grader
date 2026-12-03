import { describe, expect, it } from "vitest"
import { fromTimeDraft, toTimeDraft } from "@/lib/time/input"
import { editedTimes } from "./edited-times"

// A window opened with "now" stores seconds; the input shows minutes.
const OPENED_NOW = "2026-12-12T09:00:37.512Z"
const CLOSES = "2026-12-12T11:00:00.000Z"
const KEYS = ["opensAt", "closesAt"] as const

describe("editedTimes — only the times a draft really changes (#192)", () => {
  it("a time retyped another way (9:05, 18.30) for the same minute is not a change (#202)", () => {
    const stored = { opensAt: "2026-12-12T02:05:00.000Z", closesAt: "2026-12-12T11:30:00.000Z" }
    expect(editedTimes(stored, { opensAt: "2026-12-12T9:05", closesAt: "2026-12-12T18.30" }, KEYS)).toEqual({})
  })

  it("an untouched draft sends nothing, even when the stored time has seconds", () => {
    const stored = { opensAt: OPENED_NOW, closesAt: CLOSES }
    const draft = { opensAt: toTimeDraft(OPENED_NOW), closesAt: toTimeDraft(CLOSES) }
    expect(editedTimes(stored, draft, KEYS)).toEqual({})
  })

  it("sends a changed time, and a cleared one as null", () => {
    const stored = { opensAt: OPENED_NOW, closesAt: CLOSES }
    const later = toTimeDraft("2026-12-12T12:00:00.000Z")
    expect(editedTimes(stored, { opensAt: toTimeDraft(OPENED_NOW), closesAt: later }, KEYS)).toEqual({
      closesAt: fromTimeDraft(later),
    })
    expect(editedTimes(stored, { opensAt: "", closesAt: toTimeDraft(CLOSES) }, KEYS)).toEqual({ opensAt: null })
  })

  it("one draft applied to Groups with different times sends each only what differs", () => {
    const draft = { opensAt: toTimeDraft(OPENED_NOW), closesAt: toTimeDraft(CLOSES) }
    expect(editedTimes({ opensAt: OPENED_NOW, closesAt: null }, draft, KEYS)).toEqual({ closesAt: fromTimeDraft(draft.closesAt) })
    expect(editedTimes({ opensAt: null, closesAt: null }, draft, KEYS)).toEqual({
      opensAt: fromTimeDraft(draft.opensAt),
      closesAt: fromTimeDraft(draft.closesAt),
    })
  })
})
