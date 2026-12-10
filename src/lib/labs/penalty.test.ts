import { describe, it, expect } from "vitest"
import { afterPenalties, appliedPenalties, penaltiesApplied, type PackPenalty } from "./penalty"
import type { StepOutcome } from "./rubric"

const warn: PackPenalty = { id: "warn", label: "มี warning", when: "build.warnings >= 1", percent: 20 }
const late: PackPenalty = { id: "slow", label: "ไม่ผ่าน valgrind", when: "io.passed >= 1", percent: 50 }
const steps = (warnings: number): Record<string, StepOutcome> => ({
  build: { ok: true, warnings, errors: 0, killed: null },
  io: { ok: true, all_pass: true, passed: 2, total: 2, failed_ids: [], detail: {} },
})

describe("Pack Penalties (#214)", () => {
  it("applies the penalties whose condition holds, in pack order", () => {
    expect(appliedPenalties([warn, late], steps(0))).toEqual(["slow"])
    expect(appliedPenalties([warn, late], steps(3))).toEqual(["warn", "slow"])
  })

  it("a skipped step applies no penalty on it", () => {
    expect(appliedPenalties([warn], { build: { ok: null, skipped: "needs x" } })).toEqual([])
  })

  it("takes the percent off the whole score; several multiply", () => {
    const pack = { penalties: [warn, late] }
    expect(afterPenalties(10, pack, [])).toBe(10)
    expect(afterPenalties(10, pack, ["warn"])).toBe(8)
    expect(afterPenalties(10, pack, ["warn", "slow"])).toBe(4)
    expect(afterPenalties(7.5, pack, ["warn"])).toBe(6)
  })

  it("a pack stored before #214 (no penalties) and an id it no longer has take nothing off", () => {
    expect(afterPenalties(10, {}, ["warn"])).toBe(10)
    expect(penaltiesApplied({ penalties: [warn] }, ["gone", "warn"])).toEqual([warn])
  })
})
