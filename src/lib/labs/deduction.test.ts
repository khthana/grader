import { describe, it, expect } from "vitest"
import {
  afterDeduction,
  checkOutcomeOf,
  deductionText,
  isLoweredPercent,
  milestoneDeduction,
  NO_DEDUCTION,
  type CheckOutcome,
  type DeductionOverride,
} from "./deduction"

const sick: DeductionOverride = { percent: 0, reason: "ลาป่วย" }

describe("milestoneDeduction — the one rule (#220)", () => {
  it.each<[string, CheckOutcome, DeductionOverride | null, { status: string; percent: number; adjustable: boolean; reason: string | null }]>([
    ["no Check → 0% for everyone", { kind: "no-check" }, null, { status: "none", percent: 0, adjustable: false, reason: null }],
    ["Sitting not closed → waiting", { kind: "waiting" }, null, { status: "waiting", percent: 0, adjustable: false, reason: null }],
    ["exactly half → 0%, locked", { kind: "taken", earned: 1, max: 2 }, null, { status: "passed", percent: 0, adjustable: false, reason: null }],
    ["full marks → 0%, locked", { kind: "taken", earned: 3, max: 3 }, null, { status: "passed", percent: 0, adjustable: false, reason: null }],
    ["a locked 0% ignores an override", { kind: "taken", earned: 2, max: 3 }, { percent: 20, reason: "x" }, { status: "passed", percent: 0, adjustable: false, reason: null }],
    ["less than half → 30%", { kind: "taken", earned: 1, max: 3 }, null, { status: "failed", percent: 30, adjustable: true, reason: null }],
    ["zero → 30%", { kind: "taken", earned: 0, max: 3 }, null, { status: "failed", percent: 30, adjustable: true, reason: null }],
    ["not taken → 30%", { kind: "absent" }, null, { status: "failed", percent: 30, adjustable: true, reason: null }],
    ["lowered to 20%", { kind: "taken", earned: 1, max: 3 }, { percent: 20, reason: "สอบซ่อมไม่ได้" }, { status: "failed", percent: 20, adjustable: true, reason: "สอบซ่อมไม่ได้" }],
    ["lowered to 10%", { kind: "absent" }, { percent: 10, reason: "มาสาย" }, { status: "failed", percent: 10, adjustable: true, reason: "มาสาย" }],
    ["not taken, sick leave → 0%", { kind: "absent" }, sick, { status: "failed", percent: 0, adjustable: true, reason: "ลาป่วย" }],
    ["waiting ignores an override", { kind: "waiting" }, sick, { status: "waiting", percent: 0, adjustable: false, reason: null }],
  ])("%s", (_name, outcome, override, expected) => {
    expect(milestoneDeduction(outcome, override)).toMatchObject(expected)
  })

  it("keeps the Check score when taken, none otherwise", () => {
    expect(milestoneDeduction({ kind: "taken", earned: 1, max: 3 }, null).check).toEqual({ earned: 1, max: 3 })
    expect(milestoneDeduction({ kind: "absent" }, null).check).toBeNull()
  })

  it("only 20, 10 and 0 are lowered percents", () => {
    expect([20, 10, 0].every(isLoweredPercent)).toBe(true)
    expect([30, 5, "10", null, 15].some(isLoweredPercent)).toBe(false)
  })
})

describe("afterDeduction", () => {
  it("multiplies by (1 − deduction), 2 decimals", () => {
    expect(afterDeduction(10, { percent: 30 })).toBe(7)
    expect(afterDeduction(7.77, { percent: 10 })).toBe(6.99)
    expect(afterDeduction(9, NO_DEDUCTION)).toBe(9)
  })
})

describe("deductionText", () => {
  it("names each state in Thai", () => {
    expect(deductionText(milestoneDeduction({ kind: "waiting" }, null))).toBe("รอ Milestone Check")
    expect(deductionText(milestoneDeduction({ kind: "absent" }, null))).toBe("หัก 30%")
    expect(deductionText(milestoneDeduction({ kind: "absent" }, sick))).toBe("หัก 0% — ลาป่วย")
    expect(deductionText(milestoneDeduction({ kind: "taken", earned: 2, max: 3 }, null))).toBe("ไม่หัก (ผ่าน Milestone Check)")
  })
})

describe("checkOutcomeOf — a Student's Check from their window and attempt", () => {
  it.each<[string, "not-open" | "open" | "closed", { earned: number } | "ungraded" | null, CheckOutcome]>([
    ["no window yet → waiting", "not-open", null, { kind: "waiting" }],
    ["open, not taken → waiting", "open", null, { kind: "waiting" }],
    ["open, already submitted → still waiting", "open", { earned: 3 }, { kind: "waiting" }],
    ["closed, not graded yet → waiting", "closed", "ungraded", { kind: "waiting" }],
    ["closed, graded → taken", "closed", { earned: 1 }, { kind: "taken", earned: 1, max: 3 }],
    ["closed, no attempt → absent", "closed", null, { kind: "absent" }],
  ])("%s", (_n, state, attempt, expected) => {
    expect(checkOutcomeOf(state, attempt, 3)).toEqual(expected)
  })
})
