// What a window change's log says (#200): per window, each time that changed.
import { describe, expect, it } from "vitest"
import { OPEN_CLOSE, OPEN_DUE_CLOSE, windowChangeDetail, windowChangeLine } from "./log-detail"

const at = (iso: string) => new Date(iso)

describe("window change log detail (#200)", () => {
  it("names each time that changed, in Thai time with the date", () => {
    expect(
      windowChangeLine("กลุ่ม 1", undefined, { opensAt: at("2026-12-03T11:39:32Z"), closesAt: at("2026-12-03T11:49:32Z") }, OPEN_CLOSE)
    ).toBe("กลุ่ม 1: เปิด 3 ธ.ค. 69 18:39 ปิด 3 ธ.ค. 69 18:49")
  })

  it("leaves out a time that stayed, and says ล้าง for one cleared", () => {
    const was = { opensAt: at("2026-12-03T11:00:00Z"), dueAt: null, closesAt: at("2026-12-03T12:00:00Z") }
    expect(
      windowChangeLine("ไม่ระบุกลุ่ม", was, { opensAt: new Date(was.opensAt), dueAt: at("2026-12-04T02:00:00Z"), closesAt: null }, OPEN_DUE_CLOSE)
    ).toBe("ไม่ระบุกลุ่ม: กำหนดส่ง 4 ธ.ค. 69 09:00 ปิด ล้าง")
  })

  it("a window with nothing changed is not named", () => {
    const was = { opensAt: at("2026-12-03T11:00:00Z"), closesAt: null }
    expect(windowChangeLine("กลุ่ม 2", was, { ...was }, OPEN_CLOSE)).toBeNull()
  })

  it("joins the changed windows and extra parts with ; — ไม่เปลี่ยน when nothing changed", () => {
    expect(windowChangeDetail(["กลุ่ม 1: ปิด ล้าง", null], ["เวลาต่อคน 15 นาที"])).toBe("กลุ่ม 1: ปิด ล้าง; เวลาต่อคน 15 นาที")
    expect(windowChangeDetail([null, null])).toBe("ไม่เปลี่ยน")
  })
})
