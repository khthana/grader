import { describe, expect, it } from "vitest"
import { DEFAULT_CATEGORY, categoryScore, parseCategorySettings } from "./category"

const q = (earned: number | null, max = 10) => ({ earned, max })

describe("categoryScore", () => {
  it("scales the raw total over the full marks to scaleTo", () => {
    expect(categoryScore([q(8), q(6)], { scaleTo: 10, dropLowest: 0 })).toBe(7)
  })

  it("drops the N lowest percentages, then sums raw over max of the rest", () => {
    // 40%, 25%, 90% → 25% goes; (2 + 9) / (5 + 10) × 10
    expect(categoryScore([q(2, 5), q(5, 20), q(9, 10)], { scaleTo: 10, dropLowest: 1 })).toBe(7.33)
  })

  it("acceptance 14: a Student who missed one of 8 has the miss (0%) dropped", () => {
    const sat = [q(8), q(9), q(10), q(7), q(8), q(9), q(10)]
    const all = categoryScore([...sat, q(null)], { scaleTo: 10, dropLowest: 1 })
    expect(all).toBe(categoryScore(sat, { scaleTo: 10, dropLowest: 0 }))
    expect(all).toBe(8.71) // 61 / 70 × 10
  })

  it("of equal percentages the one with more full marks is dropped", () => {
    // 0/10 and 0/1 tie at 0% — dropping 0/10 leaves 10/11, whatever the order
    const settings = { scaleTo: 10, dropLowest: 1 }
    expect(categoryScore([q(0, 1), q(0, 10), q(10, 10)], settings)).toBe(9.09)
    expect(categoryScore([q(0, 10), q(0, 1), q(10, 10)], settings)).toBe(9.09)
  })

  it("no counted attempt counts as 0%", () => {
    expect(categoryScore([q(10), q(null)], { scaleTo: 10, dropLowest: 0 })).toBe(5)
  })

  it("0/0 → 0: no quiz, or no more quizzes than are dropped", () => {
    expect(categoryScore([], { scaleTo: 10, dropLowest: 0 })).toBe(0)
    expect(categoryScore([q(10)], { scaleTo: 10, dropLowest: 1 })).toBe(0)
    expect(categoryScore([q(0, 0)], { scaleTo: 10, dropLowest: 0 })).toBe(0)
  })

  it("rounds to 2 decimals", () => {
    expect(categoryScore([q(1, 3)], { scaleTo: 10, dropLowest: 0 })).toBe(3.33)
  })
})

describe("parseCategorySettings", () => {
  it("absent keeps the base", () => {
    expect(parseCategorySettings(undefined, DEFAULT_CATEGORY)).toEqual({ ok: true, settings: DEFAULT_CATEGORY })
  })

  it("merges sent fields over the base", () => {
    expect(parseCategorySettings({ dropLowest: 1 }, { scaleTo: 20, dropLowest: 0 })).toEqual({
      ok: true,
      settings: { scaleTo: 20, dropLowest: 1 },
    })
    expect(parseCategorySettings({ scaleTo: 12.5, dropLowest: 2 }, DEFAULT_CATEGORY)).toEqual({
      ok: true,
      settings: { scaleTo: 12.5, dropLowest: 2 },
    })
  })

  it.each([
    [{ scaleTo: 0 }],
    [{ scaleTo: -1 }],
    [{ scaleTo: 1001 }],
    [{ scaleTo: 1.234 }],
    [{ scaleTo: "10" }],
    [{ dropLowest: -1 }],
    [{ dropLowest: 1.5 }],
    [{ dropLowest: 21 }],
    [{ dropLowest: null }],
    ["10"],
    [[1]],
    [null],
  ])("rejects %j", (value) => {
    expect(parseCategorySettings(value, DEFAULT_CATEGORY).ok).toBe(false)
  })
})
