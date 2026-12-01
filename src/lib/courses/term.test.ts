import { describe, expect, it } from "vitest"
import { SEMESTERS, newestTermFirst, formatTerm, nextTerm, semesterOptions } from "./term"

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
