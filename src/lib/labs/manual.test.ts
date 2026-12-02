import { describe, expect, it } from "vitest"
import { parseLabPackJson, type LabPack } from "./pack"
import { samplePackJson } from "@/lib/test-support/lab"
import {
  bulkFullScores,
  canReuseScores,
  canScore,
  isReviewed,
  MANUAL_STEPS,
  manualItems,
  manualTotal,
  parseManualScores,
  reviewState,
} from "./manual"

const pack: LabPack = (() => {
  const p = parseLabPackJson(samplePackJson())
  if (!p.ok) throw new Error("pack")
  return p.pack
})()

describe("manualItems", () => {
  it("the rubric items with a manual part, in rubric order", () => {
    expect(manualItems(pack).map((i) => i.id)).toEqual(["R2", "R5"])
    expect(manualItems(pack)[1]).toEqual({ id: "R5", label: "อธิบาย", points: 2, manualLabel: "" })
  })
})

describe("parseManualScores", () => {
  it("takes points for manual items only, 0 … the item's manual points, 2 decimals, and an optional comment", () => {
    expect(parseManualScores(pack, { scores: { R2: 0.5, R5: 2 }, comment: " ดี " })).toEqual({
      ok: true,
      scores: { R2: 0.5, R5: 2 },
      comment: "ดี",
    })
    expect(parseManualScores(pack, { scores: { R5: 0 } })).toEqual({ ok: true, scores: { R5: 0 }, comment: undefined })
  })

  it.each([
    ["not an object", null],
    ["no scores", { comment: "x" }],
    ["an item with no manual part", { scores: { R1: 1 } }],
    ["an unknown item", { scores: { R9: 1 } }],
    ["over the manual points", { scores: { R2: 1.5 } }],
    ["negative", { scores: { R5: -1 } }],
    ["3 decimals", { scores: { R5: 0.125 } }],
    ["a string", { scores: { R5: "1" } }],
    ["a comment that isn't text", { scores: { R5: 1 }, comment: 3 }],
    ["a comment too long", { scores: { R5: 1 }, comment: "x".repeat(2001) }],
  ])("refuses %s", (_name, body) => {
    expect(parseManualScores(pack, body).ok).toBe(false)
  })

  it("a comment alone (no points) is fine", () => {
    expect(parseManualScores(pack, { scores: {}, comment: "ok" })).toEqual({ ok: true, scores: {}, comment: "ok" })
  })
})

describe("isReviewed / reviewState / manualTotal", () => {
  it("reviewed = checked and every manual item scored", () => {
    expect(isReviewed(pack, { status: "checked" }, { R2: 1, R5: 2 })).toBe(true)
    expect(isReviewed(pack, { status: "checked" }, { R2: 1 })).toBe(false)
    expect(isReviewed(pack, { status: "queued" }, { R2: 1, R5: 2 })).toBe(false)
  })

  it("a pack with no manual part: reviewed once checked", () => {
    const noManual = { ...pack, rubric: pack.rubric.map((r) => ({ ...r, manual: null })) }
    expect(isReviewed(noManual, { status: "checked" }, {})).toBe(true)
  })

  it("not submitted / pending / reviewed", () => {
    expect(reviewState(pack, null, {})).toBe("not-submitted")
    expect(reviewState(pack, { status: "running" }, {})).toBe("pending")
    expect(reviewState(pack, { status: "checked" }, { R2: 0, R5: 2 })).toBe("reviewed")
  })

  it("the total of the scores given to the pack's manual items; null when none", () => {
    expect(manualTotal(pack, { R2: 0.5, R5: 2 })).toBe(2.5)
    expect(manualTotal(pack, { R2: 1, R9: 5 })).toBe(1) // an item the rubric no longer has
    expect(manualTotal(pack, {})).toBeNull()
  })

  it("scores only a checked submission", () => {
    expect(canScore({ status: "checked" })).toBe(true)
    for (const status of ["queued", "running", "error", "superseded"]) expect(canScore({ status })).toBe(false)
  })

  it("the quick steps: 0, half rounded down to 2 decimals, full", () => {
    expect(MANUAL_STEPS.map((s) => s.of(2))).toEqual([0, 1, 2])
    expect(MANUAL_STEPS.map((s) => s.of(0.25))).toEqual([0, 0.12, 0.25])
  })
})

describe("canReuseScores — a new submission may take the earlier one's points", () => {
  const result = (hints: string[], tail?: string) => ({ hints, ...(tail === undefined ? {} : { tail_comment: tail }) })

  it("when its hints and tail comment are the same as the earlier scored one", () => {
    expect(canReuseScores(result(["printf", "no-string"], "// a"), result(["no-string", "printf"], "// a"))).toBe(true)
    expect(canReuseScores(result([]), result([]))).toBe(true)
  })

  it("not when a hint or the tail comment changed, or either isn't checked", () => {
    expect(canReuseScores(result(["printf"]), result([]))).toBe(false)
    expect(canReuseScores(result([], "// a"), result([], "// b"))).toBe(false)
    expect(canReuseScores(null, result([]))).toBe(false)
    expect(canReuseScores(result([]), null)).toBe(false)
  })
})

describe("bulkFullScores", () => {
  it("full manual points on every manual item", () => {
    expect(bulkFullScores(pack)).toEqual({ R2: 1, R5: 2 })
  })
})
