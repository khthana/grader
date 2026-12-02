import { describe, expect, it } from "vitest"
import { allItemsPassed, unitFailureReason, unitReferenceHeadline, unitPassedText } from "./unit-text"

describe("unit-text", () => {
  it("allItemsPassed: every Test Item, and a block with none never passes", () => {
    expect(allItemsPassed({ items: 3, passing: 3 })).toBe(true)
    expect(allItemsPassed({ items: 3, passing: 2 })).toBe(false)
    expect(allItemsPassed({ items: 0, passing: 0 })).toBe(false)
  })

  it("unitReferenceHeadline: the รันเฉลย headline (#170)", () => {
    expect(unitReferenceHeadline({ items: 5, passing: 5, failure: null })).toBe("✅ ผ่าน 5/5 ข้อ")
    expect(unitReferenceHeadline({ items: 5, passing: 2, failure: { item: 3, kind: "assertion" } })).toBe("🔴 ผ่าน 2/5 ข้อ")
    expect(unitReferenceHeadline({ items: 0, passing: 0, failure: null })).toBe("🔴 ไม่มี Test Item ใน Unit Test Code")
    // Broken Unit Test Code / runner down: 0 items, but not "no Test Item".
    expect(unitReferenceHeadline({ items: 0, passing: 0, failure: { item: 0, kind: "tests" } })).toBe("🔴 ตรวจไม่ได้")
  })

  it("unitPassedText: the Passing Run", () => {
    expect(unitPassedText(3, 3)).toBe("ผ่านทุกข้อ (3 ข้อ) ✓")
    expect(unitPassedText(2, 3)).toBe("ข้อ 1–2 ผ่าน ✓")
    expect(unitPassedText(0, 3)).toBeNull()
  })

  it("a load error / premature end / timeout each say so", () => {
    expect(unitFailureReason({ item: 0, kind: "load", errorType: "SyntaxError", errorMessage: "invalid syntax" })).toBe(
      "โค้ดของคุณมีข้อผิดพลาด: SyntaxError: invalid syntax"
    )
    expect(unitFailureReason({ item: 2, kind: "ended" })).toContain("จบก่อนตรวจครบ")
    expect(unitFailureReason({ item: 2, kind: "timeout" })).toBe("ใช้เวลานานเกินไป")
  })
})
