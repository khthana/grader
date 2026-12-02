import { describe, it, expect } from "vitest"
import { setAllHidden, visibleCaseCount } from "./hidden-cases"

const cases = (...hidden: boolean[]) => hidden.map((isHidden, i) => ({ id: i, isHidden }))

describe("hidden Test Cases in the editor", () => {
  it("counts the cases a Student sees", () => {
    expect(visibleCaseCount(cases(false, true, false))).toBe(2)
    expect(visibleCaseCount(cases(true, true))).toBe(0)
    expect(visibleCaseCount([])).toBe(0)
  })

  it("the toggle hides every case while any is visible, else shows them all", () => {
    expect(setAllHidden(cases(false, true, false)).map((c) => c.isHidden)).toEqual([true, true, true])
    expect(setAllHidden(cases(true, true)).map((c) => c.isHidden)).toEqual([false, false])
  })

  it("keeps everything else about a case", () => {
    expect(setAllHidden([{ id: 7, isHidden: false, input: "1 2" }])).toEqual([{ id: 7, isHidden: true, input: "1 2" }])
  })
})
