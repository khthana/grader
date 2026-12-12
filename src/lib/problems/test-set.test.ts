import { describe, it, expect } from "vitest"
import {
  SHARED,
  casesForGroup,
  splitAcross,
  testSetError,
  testSetFor,
  testSetGroups,
  testSetMode,
  staffTestGroup,
  testSetLogDetail,
  rosterTestGroups,
} from "./test-set"

// #225 — Split Test Set: one rule for which Test Cases a Group runs.

const c = (groupKey: string, score = 1, extra: Partial<{ id: number; isHidden: boolean }> = {}) => ({
  id: extra.id ?? 0,
  input: `in-${groupKey}`,
  expectedOutput: "out",
  isHidden: extra.isHidden ?? false,
  score,
  sortOrder: 0,
  groupKey,
})

describe("testSetMode", () => {
  it("is shared when no case names a Group (every Problem before #225)", () => {
    expect(testSetMode([c(SHARED), c(SHARED)])).toBe("shared")
    expect(testSetMode([])).toBe("shared")
  })
  it("is split when the cases name Groups", () => {
    expect(testSetMode([c("17"), c("18")])).toBe("split")
  })
})

describe("testSetGroups", () => {
  it("lists each Group once, in numeric order", () => {
    expect(testSetGroups([c("18"), c("9"), c("18"), c("17")])).toEqual(["9", "17", "18"])
  })
  it("is empty for a Shared set", () => {
    expect(testSetGroups([c(SHARED)])).toEqual([])
  })
})

describe("casesForGroup", () => {
  const split = [c("17", 1, { id: 1 }), c("18", 1, { id: 2 }), c("17", 1, { id: 3 })]

  it("gives every Group the whole Shared set", () => {
    const shared = [c(SHARED, 1, { id: 1 })]
    expect(casesForGroup(shared, "17")).toEqual(shared)
    expect(casesForGroup(shared, null)).toEqual(shared)
  })
  it("gives a Group only its own cases", () => {
    expect(casesForGroup(split, "17").map((x) => x.id)).toEqual([1, 3])
    expect(casesForGroup(split, "18").map((x) => x.id)).toEqual([2])
  })
  it("never falls back to another Group's set", () => {
    expect(casesForGroup(split, "19")).toEqual([])
    expect(casesForGroup(split, null)).toEqual([])
    expect(casesForGroup(split, "")).toEqual([])
  })
})

describe("testSetFor", () => {
  it("narrows the Problem to the Group's cases", () => {
    const p = { id: 7, testCases: [c("17", 1, { id: 1 }), c("18", 1, { id: 2 })] }
    expect(testSetFor(p, "18")?.testCases.map((x) => x.id)).toEqual([2])
  })
  it("is null when a Split Problem has no cases for the Group", () => {
    const p = { id: 7, testCases: [c("17")] }
    expect(testSetFor(p, "18")).toBeNull()
    expect(testSetFor(p, null)).toBeNull()
  })
  it("returns a Shared Problem unchanged", () => {
    const p = { id: 7, testCases: [c(SHARED)] }
    expect(testSetFor(p, null)).toBe(p)
  })
})

describe("staffTestGroup", () => {
  const cases = [c("17"), c("18")]
  it("takes the requested Group when the set has it", () => {
    expect(staffTestGroup(cases, "18")).toBe("18")
  })
  it("falls back to the first Group otherwise", () => {
    expect(staffTestGroup(cases, "99")).toBe("17")
    expect(staffTestGroup(cases, null)).toBe("17")
  })
  it("is null for a Shared set", () => {
    expect(staffTestGroup([c(SHARED)], "17")).toBeNull()
  })
})

describe("testSetError", () => {
  it("accepts a Shared set", () => {
    expect(testSetError([c(SHARED), c(SHARED, 3)])).toBeNull()
  })
  it("accepts Groups with equal totals, whatever the case counts", () => {
    expect(testSetError([c("17", 2), c("18", 1), c("18", 1)])).toBeNull()
  })
  it("refuses a mix of Shared and Group cases", () => {
    expect(testSetError([c(SHARED), c("17")])).toMatch(/ทุก test case ต้องระบุกลุ่ม/)
  })
  it("refuses unequal Group totals, naming them", () => {
    expect(testSetError([c("17", 2), c("18", 1)])).toBe(
      "คะแนนรวมของแต่ละกลุ่มต้องเท่ากัน (กลุ่ม 17 = 2, กลุ่ม 18 = 1)"
    )
  })
  it("refuses a tab with no cases when the tabs are given", () => {
    expect(testSetError([c("17"), c("18")], ["17", "18", "19"])).toBe("กลุ่ม 19 ยังไม่มี test case")
  })
})

describe("splitAcross", () => {
  it("copies a Shared set to every Group, in order", () => {
    const shared = [
      { ...c(SHARED, 2, { id: 1 }), input: "a", sortOrder: 0 },
      { ...c(SHARED, 1, { id: 2, isHidden: true }), input: "b", sortOrder: 1 },
    ]
    const split = splitAcross(shared, ["17", "18"])
    expect(split.map((x) => [x.groupKey, x.input, x.score, x.isHidden, x.sortOrder])).toEqual([
      ["17", "a", 2, false, 0],
      ["17", "b", 1, true, 1],
      ["18", "a", 2, false, 2],
      ["18", "b", 1, true, 3],
    ])
    expect(split.every((x) => !("id" in x))).toBe(true)
    expect(testSetError(split)).toBeNull()
  })
})

describe("testSetLogDetail", () => {
  const tc = (groupKey: string, input: string) => ({ input, expectedOutput: "o", isHidden: false, score: 1, groupKey })
  it("is null for a Shared set before and after", () => {
    expect(testSetLogDetail([tc(SHARED, "a")], [tc(SHARED, "b")])).toBeNull()
  })
  it("names the Groups when the set is split", () => {
    expect(testSetLogDetail([tc(SHARED, "a")], [tc("17", "a"), tc("18", "a")])).toBe(
      "test case: เปลี่ยนเป็นแยกตามกลุ่ม (กลุ่ม 17, กลุ่ม 18)"
    )
  })
  it("names only the Groups whose cases changed", () => {
    expect(testSetLogDetail([tc("17", "a"), tc("18", "a")], [tc("17", "a"), tc("18", "b")])).toBe(
      "test case แยกตามกลุ่ม: แก้กลุ่ม 18"
    )
    expect(testSetLogDetail([tc("17", "a")], [tc("17", "a")])).toBeNull()
  })
  it("says when a set goes back to Shared", () => {
    expect(testSetLogDetail([tc("17", "a")], [tc(SHARED, "a")])).toBe("test case: เปลี่ยนจากแยกตามกลุ่มเป็นใช้ร่วมกัน")
  })
})

describe("rosterTestGroups", () => {
  it("keeps the named Groups, trimmed, in numeric order", () => {
    expect(rosterTestGroups(["18", " 17 ", null, "", "9"])).toEqual(["9", "17", "18"])
  })
})
