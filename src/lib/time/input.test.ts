// A schedule form's date + 24-hour time, read and written in Bangkok time (#202).
import { describe, expect, it } from "vitest"
import {
  fromTimeDraft,
  joinDateDraft,
  joinTimeDraft,
  splitDateDraft,
  splitTimeDraft,
  thaiYearOptions,
  timeDraftError,
  toTimeDraft,
} from "./input"

describe("toTimeDraft — an instant as the form shows it, in Bangkok", () => {
  it("is Bangkok's date and 24-hour time, whatever the machine's zone", () => {
    expect(toTimeDraft("2026-12-03T11:39:32.195Z")).toBe("2026-12-03T18:39")
    expect(toTimeDraft(new Date("2026-12-03T17:30:00Z"))).toBe("2026-12-04T00:30")
  })

  it("empty stays empty", () => {
    expect(toTimeDraft(null)).toBe("")
    expect(toTimeDraft(undefined)).toBe("")
  })
})

describe("fromTimeDraft — the form's date + time back to an instant", () => {
  it("reads the time as Bangkok time", () => {
    expect(fromTimeDraft("2026-12-03T18:39")).toBe("2026-12-03T11:39:00.000Z")
    expect(fromTimeDraft("2026-12-04T00:30")).toBe("2026-12-03T17:30:00.000Z")
  })

  it("round-trips a stored minute without moving it", () => {
    const iso = "2026-12-02T09:30:00.000Z"
    expect(fromTimeDraft(toTimeDraft(iso))).toBe(iso)
  })

  it("takes a one-digit hour and the Thai 18.30 form", () => {
    expect(fromTimeDraft("2026-12-03T9:05")).toBe("2026-12-03T02:05:00.000Z")
    expect(fromTimeDraft("2026-12-03T18.30")).toBe("2026-12-03T11:30:00.000Z")
  })

  it("empty is no time", () => {
    expect(fromTimeDraft("")).toBeNull()
    expect(fromTimeDraft("T")).toBeNull()
  })

  it("refuses a malformed time rather than guess", () => {
    expect(() => fromTimeDraft("2026-12-03T25:00")).toThrow()
  })
})

describe("timeDraftError — what the form says about a field", () => {
  it("nothing for a good or empty field", () => {
    expect(timeDraftError("2026-12-03T18:39")).toBeNull()
    expect(timeDraftError("")).toBeNull()
  })

  it("a time that is not 24-hour HH:MM", () => {
    for (const bad of ["2026-12-03T6pm", "2026-12-03T24:00", "2026-12-03T18:60", "2026-12-03T1839", "2026-12-03T18:3"]) {
      expect(timeDraftError(bad)).toBe("เวลาต้องเป็นแบบ 24 ชั่วโมง เช่น 18:30")
    }
  })

  it("a date without a time, or a time without a date", () => {
    expect(timeDraftError("2026-12-03T")).toBe("ใส่เวลาด้วย")
    expect(timeDraftError("T18:30")).toBe("ใส่วันที่ด้วย")
  })
})

describe("splitTimeDraft / joinTimeDraft — the two inputs of one field", () => {
  it("splits at T and joins back; both empty is an empty draft", () => {
    expect(splitTimeDraft("2026-12-03T18:39")).toEqual({ date: "2026-12-03", time: "18:39" })
    expect(splitTimeDraft("")).toEqual({ date: "", time: "" })
    expect(joinTimeDraft("2026-12-03", "18:3")).toBe("2026-12-03T18:3")
    expect(joinTimeDraft("", "")).toBe("")
  })
})

describe("splitDateDraft / joinDateDraft — the day, month and พ.ศ. year pickers", () => {
  it("splits a date into day, month and the Buddhist-era year", () => {
    expect(splitDateDraft("2026-12-17")).toEqual({ day: "17", month: "12", year: "2569" })
    expect(splitDateDraft("")).toEqual({ day: "", month: "", year: "" })
  })

  it("joins them back to a CE date; a partly picked date keeps what was picked", () => {
    expect(joinDateDraft({ day: "7", month: "1", year: "2570" })).toBe("2027-01-07")
    expect(joinDateDraft({ day: "", month: "", year: "" })).toBe("")
    const partial = joinDateDraft({ day: "17", month: "", year: "2569" })
    expect(splitDateDraft(partial)).toEqual({ day: "17", month: "", year: "2569" })
    expect(timeDraftError(joinTimeDraft(partial, "23:59"))).toBe("ใส่วันที่ด้วย")
  })
})

describe("timeDraftError — a date that does not exist", () => {
  it("refuses 31 ก.พ.", () => {
    expect(timeDraftError("2026-02-31T10:00")).toBe("ไม่มีวันที่นี้ในปฏิทิน")
    expect(timeDraftError("2028-02-29T10:00")).toBeNull()
  })
})

describe("thaiYearOptions — the พ.ศ. years a picker offers", () => {
  it("is last year to two years ahead, plus the picked year when outside", () => {
    expect(thaiYearOptions(new Date("2026-12-12T00:00:00Z"), "")).toEqual(["2568", "2569", "2570", "2571"])
    expect(thaiYearOptions(new Date("2026-12-12T00:00:00Z"), "2565")).toEqual(["2565", "2568", "2569", "2570", "2571"])
  })
})
