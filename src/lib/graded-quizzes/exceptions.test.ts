import { describe, it, expect } from "vitest"
import {
  MAX_EXTEND_MIN,
  MAX_VOID_REASON_CHARS,
  extendRefusal,
  extendedDeadline,
  keepsStaffScore,
  mergeMakeup,
  parseExtendMinutes,
  parseVoidReason,
  sittingWindowFor,
  type Makeup,
} from "./exceptions"

const t = (hhmm: string) => new Date(`2026-12-01T${hhmm}:00Z`)
const now = t("10:00")

describe("Extend (#143)", () => {
  it("takes whole minutes 1 … MAX_EXTEND_MIN", () => {
    expect(parseExtendMinutes({ minutes: 10 })).toBe(10)
    expect(parseExtendMinutes({ minutes: MAX_EXTEND_MIN })).toBe(MAX_EXTEND_MIN)
    for (const minutes of [0, -5, 1.5, MAX_EXTEND_MIN + 1, "10", null, undefined]) {
      expect(parseExtendMinutes({ minutes }), String(minutes)).toBeNull()
    }
    expect(parseExtendMinutes(null)).toBeNull()
  })

  it("adds the minutes to the deadline — or to now, once the deadline has passed", () => {
    expect(extendedDeadline(t("10:20"), 10, now)).toEqual(t("10:30"))
    expect(extendedDeadline(t("09:40"), 10, now)).toEqual(t("10:10"))
  })

  it("extends a running or timed-out attempt, never one the Student or staff submitted", () => {
    const base = { deadlineAt: t("10:20"), submittedAt: null, submitReason: null }
    expect(extendRefusal(base)).toBeNull()
    expect(extendRefusal({ ...base, deadlineAt: t("09:00") })).toBeNull() // timed out, not written down
    expect(extendRefusal({ ...base, submittedAt: t("09:00"), submitReason: "timeout" })).toBeNull()
    expect(extendRefusal({ ...base, submittedAt: t("09:50"), submitReason: "user" })).toMatch(/ส่งเอง/)
    expect(extendRefusal({ ...base, submittedAt: t("09:50"), submitReason: "instructor" })).toMatch(/ส่ง/)
  })

  it("refuses once results are released — the Student has seen the key", () => {
    const base = { deadlineAt: t("10:20"), submittedAt: null, submitReason: null }
    expect(extendRefusal(base, { released: true })).toMatch(/ประกาศผล/)
    expect(extendRefusal({ ...base, submittedAt: t("09:00"), submitReason: "timeout" }, { released: true })).toMatch(/ประกาศผล/)
  })
})

describe("Void (#143)", () => {
  it("needs a reason, trimmed, at most MAX_VOID_REASON_CHARS", () => {
    expect(parseVoidReason({ reason: "  ป่วย  " })).toEqual({ ok: true, reason: "ป่วย" })
    for (const body of [{ reason: "" }, { reason: "   " }, { reason: 3 }, {}, null]) {
      expect(parseVoidReason(body).ok, JSON.stringify(body)).toBe(false)
    }
    expect(parseVoidReason({ reason: "x".repeat(MAX_VOID_REASON_CHARS + 1) }).ok).toBe(false)
  })
})

describe("Make-up Sitting (#143)", () => {
  const codes = (...cs: string[]) => {
    let i = 0
    return () => cs[i++]
  }
  const grant = (body: unknown, stored: Makeup | null = null, newCode = codes("1111", "2222", "3333")) =>
    mergeMakeup(body, { stored, now, newCode })

  it("a first grant needs open + close instants and a reason, and draws its own Access Code", () => {
    expect(grant({ opensAt: "now", closesAt: "2026-12-01T11:00:00Z", reason: "ขาดสอบ (ป่วย)" })).toEqual({
      ok: true,
      makeup: { opensAt: now, closesAt: t("11:00"), accessCode: "1111", reason: "ขาดสอบ (ป่วย)" },
    })
    expect(grant({ opensAt: "now", closesAt: "2026-12-01T11:00:00Z" }).ok).toBe(false)
    expect(grant({ opensAt: "now", reason: "x" }).ok).toBe(false)
    expect(grant({ closesAt: "2026-12-01T11:00:00Z", reason: "x" }).ok).toBe(false)
    expect(grant({ opensAt: "bad", closesAt: "2026-12-01T11:00:00Z", reason: "x" }).ok).toBe(false)
    expect(grant(null).ok).toBe(false)
  })

  it("the close comes after the open", () => {
    const r = grant({ opensAt: "2026-12-01T11:00:00Z", closesAt: "2026-12-01T11:00:00Z", reason: "x" })
    expect(r).toEqual({ ok: false, error: expect.stringMatching(/หลังเวลาเปิด/) })
  })

  it("an edit keeps what it omits, and keeps the code unless the open moves or a closed one comes back", () => {
    const stored: Makeup = { opensAt: t("09:30"), closesAt: t("11:00"), accessCode: "1111", reason: "ป่วย" }
    // Only the close moved (still open): same code.
    expect(grant({ closesAt: "2026-12-01T11:30:00Z" }, stored, codes("1111", "2222"))).toEqual({
      ok: true,
      makeup: { ...stored, closesAt: t("11:30") },
    })
    // The open moved: a new code — never the one it had.
    expect(grant({ opensAt: "2026-12-01T13:00:00Z", closesAt: "2026-12-01T14:00:00Z" }, stored, codes("1111", "2222"))).toEqual({
      ok: true,
      makeup: { opensAt: t("13:00"), closesAt: t("14:00"), accessCode: "2222", reason: "ป่วย" },
    })
    // A closed one brought back: a new code.
    const closed = { ...stored, closesAt: t("09:45") }
    const back = grant({ closesAt: "2026-12-01T11:00:00Z" }, closed, codes("3333"))
    expect(back.ok && back.makeup.accessCode).toBe("3333")
  })

  it("replaces the Group's window while it exists", () => {
    const group = { groupKey: "1", opensAt: t("08:00"), closesAt: t("09:00"), accessCode: "9999" }
    const makeup: Makeup = { opensAt: t("13:00"), closesAt: t("14:00"), accessCode: "1111", reason: "ป่วย" }
    expect(sittingWindowFor("1", group, makeup)).toEqual({
      source: "makeup",
      window: { groupKey: "1", opensAt: t("13:00"), closesAt: t("14:00"), accessCode: "1111" },
    })
    expect(sittingWindowFor("1", group, null)).toEqual({ source: "window", window: group })
    expect(sittingWindowFor("1", null, null)).toEqual({ source: "window", window: null })
  })
})

describe("keepsStaffScore (#149)", () => {
  it("keeps staff's review / override when the answer graded then is the answer now", () => {
    expect(keepsStaffScore("B", "B")).toBe(true)
    expect(keepsStaffScore("ข้อความ", "ข้อความ")).toBe(true)
    // a fill answer whatever the key order JSONB hands back
    expect(keepsStaffScore({ b1: "x", b2: "y" }, { b2: "y", b1: "x" })).toBe(true)
    // unanswered then and now — a text typed and erased is still unanswered
    expect(keepsStaffScore(null, undefined)).toBe(true)
    expect(keepsStaffScore(null, "")).toBe(true)
    expect(keepsStaffScore(null, "   ")).toBe(true)
    expect(keepsStaffScore(null, { w: "", fix: " " })).toBe(true)
    // spaces around a text don't change it (scoring trims them too)
    expect(keepsStaffScore("ข้อความ", "  ข้อความ \n")).toBe(true)
    expect(keepsStaffScore({ fix: "n*10" }, { fix: " n*10", w: "" })).toBe(true)
  })

  it("drops it once the answer changed", () => {
    expect(keepsStaffScore("B", "A")).toBe(false)
    expect(keepsStaffScore("ข้อความ", "ข้อความ ใหม่")).toBe(false)
    expect(keepsStaffScore({ b1: "x" }, { b1: "z" })).toBe(false)
    expect(keepsStaffScore("B", undefined)).toBe(false)
    expect(keepsStaffScore(null, "B")).toBe(false)
  })
})
