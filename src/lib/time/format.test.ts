import { describe, expect, it } from "vitest"
import { formatCalendarDate, formatClock, formatInstant, formatInstantWithYear, formatTimes } from "./format"

// #201: the one date-time format every schedule reads — Bangkok time, weekday,
// 24-hour, the year (พ.ศ.) only when it is not the current one.
describe("formatInstant / formatTimes (#201)", () => {
  const NOW = new Date("2026-12-03T05:00:00Z")

  it("one instant: weekday, day, month, 24-hour time; no year this year", () => {
    expect(formatInstant("2026-12-03T11:39:32Z", NOW)).toBe("พฤ. 3 ธ.ค. 18:39")
  })

  it("another year shows its พ.ศ. year", () => {
    expect(formatInstant("2027-01-04T02:00:00Z", NOW)).toBe("จ. 4 ม.ค. 2570 09:00")
  })

  it("Bangkok's day, not UTC's: 23:30 UTC is the next morning", () => {
    expect(formatInstant("2026-12-03T23:30:00Z", NOW)).toBe("ศ. 4 ธ.ค. 06:30")
  })

  it("a same-day open–close is one date with its two times", () => {
    expect(formatTimes(["2026-12-03T11:39:32Z", "2026-12-03T11:49:32Z"], NOW)).toBe("พฤ. 3 ธ.ค. 18:39–18:49")
  })

  it("three times (a Lab's open, due, close) keep each its date, so they never read as one range", () => {
    expect(formatTimes(["2026-12-03T02:00:00Z", "2026-12-03T03:00:00Z", "2026-12-03T04:00:00Z"], NOW)).toBe(
      "พฤ. 3 ธ.ค. 09:00 – พฤ. 3 ธ.ค. 10:00 – พฤ. 3 ธ.ค. 11:00"
    )
  })

  it("a window into next year shows that year on its close only", () => {
    expect(formatTimes(["2026-12-31T10:00:00Z", "2027-01-01T10:00:00Z"], NOW)).toBe("พฤ. 31 ธ.ค. 17:00 – ศ. 1 ม.ค. 2570 17:00")
  })

  it("across days, each time has its date", () => {
    expect(formatTimes(["2026-12-03T11:39:00Z", "2026-12-04T02:00:00Z"], NOW)).toBe("พฤ. 3 ธ.ค. 18:39 – ศ. 4 ธ.ค. 09:00")
  })

  it("a time not set is —", () => {
    expect(formatTimes(["2026-12-03T11:39:00Z", null], NOW)).toBe("พฤ. 3 ธ.ค. 18:39 – —")
    expect(formatTimes([null, "2026-12-03T11:39:00Z"], NOW)).toBe("— – พฤ. 3 ธ.ค. 18:39")
  })

  it("takes a Date too", () => {
    expect(formatInstant(new Date("2026-12-03T11:39:32Z"), NOW)).toBe("พฤ. 3 ธ.ค. 18:39")
  })
})

describe("formatInstantWithYear (#202)", () => {
  it("always names the year — a form's readout", () => {
    expect(formatInstantWithYear("2026-12-03T11:39:00Z")).toBe("พฤ. 3 ธ.ค. 2569 18:39")
  })
})

describe("formatClock (#203)", () => {
  it("today is the time alone; another day is dated", () => {
    const now = new Date("2026-12-03T11:00:00Z")
    expect(formatClock("2026-12-03T11:49:00Z", now)).toBe("18:49")
    expect(formatClock("2026-12-03T17:30:00Z", now)).toBe("ศ. 4 ธ.ค. 00:30")
  })
})

describe("formatCalendarDate — a picked date (no time) in Thai", () => {
  it("is the weekday, day, Thai month and พ.ศ. year", () => {
    expect(formatCalendarDate("2026-12-17")).toBe("พฤ. 17 ธ.ค. 2569")
    expect(formatCalendarDate("2027-01-04")).toBe("จ. 4 ม.ค. 2570")
  })
  it("is null for no date or a malformed one", () => {
    expect(formatCalendarDate("")).toBeNull()
    expect(formatCalendarDate("2026--17")).toBeNull()
  })
})
