import { describe, expect, it } from "vitest"
import { SEMESTERS, newestTermFirst, formatTerm, nextTerm, semesterOptions, isEarlierTerm } from "./term"

const c = (code: string, year: number, semester: number) => ({ code, year, semester })

describe("formatTerm", () => {
  it("writes the Term semester first", () => {
    expect(formatTerm({ year: 2569, semester: 2 })).toBe("2/2569")
    expect(formatTerm({ year: 2570, semester: 1 })).toBe("1/2570")
  })
})

describe("nextTerm (#153)", () => {
  it("semester 1 → semester 2 of the same year; semester 2 → semester 1 of the next", () => {
    expect(nextTerm({ year: 2569, semester: 1 })).toEqual({ year: 2569, semester: 2 })
    expect(nextTerm({ year: 2569, semester: 2 })).toEqual({ year: 2570, semester: 1 })
  })

  it("a stored semester-3 Course is followed by semester 1 of the next year", () => {
    expect(nextTerm({ year: 2569, semester: 3 })).toEqual({ year: 2570, semester: 1 })
  })

  it("only semesters 1 and 2 exist", () => {
    expect(SEMESTERS).toEqual([1, 2])
  })

  it("a form offers 1 and 2, plus a stored Course's older semester", () => {
    expect(semesterOptions()).toEqual([1, 2])
    expect(semesterOptions(2)).toEqual([1, 2])
    expect(semesterOptions(3)).toEqual([1, 2, 3])
  })
})

describe("newestTermFirst", () => {
  const sorted = (courses: ReturnType<typeof c>[]) =>
    [...courses].sort(newestTermFirst).map((x) => `${x.code} ${formatTerm(x)}`)

  it("puts the newest Term first — a later year, then the later semester of one year", () => {
    expect(sorted([c("A", 2569, 1), c("A", 2570, 1), c("A", 2569, 2)])).toEqual(["A 1/2570", "A 2/2569", "A 1/2569"])
  })

  it("orders Courses of one Term by code", () => {
    expect(sorted([c("B", 2569, 2), c("A", 2569, 1), c("A", 2569, 2), c("C", 2570, 1)])).toEqual([
      "C 1/2570",
      "A 2/2569",
      "B 2/2569",
      "A 1/2569",
    ])
  })
})

describe("isEarlierTerm — ภาคเก่า, judged from the Courses the viewer can reach (#155)", () => {
  const old = c("01076021", 2569, 2)

  it("is earlier when the same code is reachable in a later Term", () => {
    expect(isEarlierTerm(old, [old, c("01076021", 2570, 2)])).toBe(true)
  })

  it("is not earlier when it is the only one reachable", () => {
    expect(isEarlierTerm(old, [old])).toBe(false)
  })

  it("a later Term of a different code doesn't count", () => {
    expect(isEarlierTerm(old, [old, c("01076022", 2570, 1)])).toBe(false)
  })

  it("semester 1 is earlier than semester 2 of the same year", () => {
    const s1 = c("01076021", 2570, 1)
    const s2 = c("01076021", 2570, 2)
    expect(isEarlierTerm(s1, [s1, s2])).toBe(true)
    expect(isEarlierTerm(s2, [s1, s2])).toBe(false)
  })

  it("the newest of several is not earlier; every other one is", () => {
    const all = [c("01076021", 2568, 2), old, c("01076021", 2570, 2)]
    expect(all.map((each) => isEarlierTerm(each, all))).toEqual([true, true, false])
  })
})
