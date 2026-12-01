import { describe, it, expect } from "vitest"
import { releaseWarnings } from "./release"

const now = new Date("2026-12-01T10:00:00Z")
const at = (min: number) => new Date(now.getTime() + min * 60_000)
const win = (groupKey: string, opensAt: Date | null, closesAt: Date | null) => ({ groupKey, opensAt, closesAt, accessCode: null })

describe("releaseWarnings — what staff are told before releasing (never a block) (#140)", () => {
  it("nothing to warn about: every window closed, every answer scored", () => {
    expect(releaseWarnings({ windows: [win("1", at(-60), at(-10))], pendingShort: 0 }, now)).toEqual([])
  })

  it("warns of a window still open, one scheduled, and short answers not yet scored", () => {
    const warnings = releaseWarnings(
      {
        windows: [win("1", at(-60), at(-10)), win("2", at(-5), at(30)), win("3", at(60), at(90)), win("", null, null)],
        pendingShort: 4,
      },
      now
    )
    expect(warnings).toEqual([
      "กลุ่ม 2 ยังเปิดสอบอยู่",
      "กลุ่ม 3 นัดเปิดสอบไว้แล้ว แต่ยังไม่ถึงเวลา",
      "ยังมีคำตอบข้อตอบสั้นที่ยังไม่ตรวจ 4 คำตอบ",
    ])
  })

  it("warns of a Make-up Sitting still open or scheduled, by the Student's name (#143)", () => {
    const makeup = (name: string, opensAt: Date, closesAt: Date) => ({ name, opensAt, closesAt })
    const warnings = releaseWarnings(
      {
        windows: [],
        makeups: [makeup("นายก", at(-60), at(-10)), makeup("นายข", at(-5), at(30)), makeup("นางค", at(60), at(90))],
        pendingShort: 0,
      },
      now
    )
    expect(warnings).toEqual(["สอบย้อนหลังของ นายข ยังเปิดอยู่", "สอบย้อนหลังของ นางค นัดไว้แล้ว แต่ยังไม่ถึงเวลา"])
  })
})
