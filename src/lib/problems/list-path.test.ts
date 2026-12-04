import { describe, expect, it } from "vitest"
import { parseWeekParam, problemsListPath } from "./list-path"

describe("problemsListPath", () => {
  it("opens the list on the Problem's Week", () => {
    expect(problemsListPath("/courses/C01/2567/1", 2)).toBe("/courses/C01/2567/1/problems?week=2")
  })

  it("no Week → the plain list", () => {
    expect(problemsListPath("/courses/C01/2567/1", null)).toBe("/courses/C01/2567/1/problems")
    expect(problemsListPath("/courses/C01/2567/1")).toBe("/courses/C01/2567/1/problems")
  })
})

describe("parseWeekParam", () => {
  it("reads a Week number", () => {
    expect(parseWeekParam("3")).toBe(3)
  })

  it("missing or not a positive whole number → undefined", () => {
    for (const v of [undefined, "", "x", "0", "-1", "2.5"]) expect(parseWeekParam(v)).toBeUndefined()
  })
})
