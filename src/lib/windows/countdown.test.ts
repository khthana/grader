// What staff are told about an open Sitting Window's close (#203).
import { describe, expect, it } from "vitest"
import { closesInText, extendedMessage, openedMessage } from "./countdown"

const NOW = new Date("2026-12-03T11:39:32Z") // พฤ. 3 ธ.ค. 18:39 Bangkok

describe("closesInText — the countdown on an open window's line", () => {
  it("whole minutes left, rounded up", () => {
    expect(closesInText("2026-12-03T11:49:32Z", NOW)).toBe("ปิดใน 10 นาที")
    expect(closesInText("2026-12-03T11:40:00Z", NOW)).toBe("ปิดใน 1 นาที")
  })

  it("hours and minutes past an hour", () => {
    expect(closesInText("2026-12-03T13:09:32Z", NOW)).toBe("ปิดใน 1 ชม. 30 นาที")
    expect(closesInText("2026-12-03T13:39:32Z", NOW)).toBe("ปิดใน 2 ชม.")
  })

  it("nothing when there is no close, it has passed, or it is a day or more away", () => {
    expect(closesInText(null, NOW)).toBeNull()
    expect(closesInText("2026-12-03T11:39:32Z", NOW)).toBeNull()
    expect(closesInText("2026-12-04T11:39:32Z", NOW)).toBeNull()
  })
})

describe("openedMessage — the toast after opening", () => {
  it("names the close the server set, as a time when it is today", () => {
    expect(openedMessage("กลุ่ม 1", "2026-12-03T11:49:32Z", NOW)).toBe("เปิดให้ทำ กลุ่ม 1 แล้ว — ปิดเองเวลา 18:49")
  })

  it("with its date when it is another day", () => {
    expect(openedMessage("กลุ่ม 1", "2026-12-04T02:00:00Z", NOW)).toBe("เปิดให้ทำ กลุ่ม 1 แล้ว — ปิดเองเวลา ศ. 4 ธ.ค. 09:00")
  })

  it("says so when there is no close", () => {
    // spaced like the close toast, "ปิดให้ทำ กลุ่ม 1 แล้ว"
    expect(openedMessage("กลุ่ม 1", null, NOW)).toBe("เปิดให้ทำ กลุ่ม 1 แล้ว — ยังไม่ตั้งเวลาปิด จะไม่ปิดเอง")
  })
})

describe("extendedMessage — the toast after +10 นาที (#204)", () => {
  it("names the new close", () => {
    expect(extendedMessage("กลุ่ม 1", 10, "2026-12-03T11:59:32Z", NOW)).toBe("ขยายเวลา กลุ่ม 1 +10 นาที — ปิดเองเวลา 18:59")
  })
})
