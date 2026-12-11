import { describe, expect, it } from "vitest"
import { tagBanner, tagBannerText } from "./tag-banner"

describe("tag banner (#217)", () => {
  it("no tag → none; tag, nothing counted → not-sent; another commit → moved; the counted one → none", () => {
    expect(tagBanner("m1", null, "a")).toBeNull()
    expect(tagBanner("m1", "a", null)).toEqual({ kind: "not-sent", tag: "m1" })
    expect(tagBanner("m1", "b", "a")).toEqual({ kind: "moved", tag: "m1" })
    expect(tagBanner("m1", "a", "a")).toBeNull()
  })
  it("says it in Thai", () => {
    expect(tagBannerText({ kind: "not-sent", tag: "m1" })).toBe("พบ tag m1 แต่ยังไม่ได้กดส่ง งานยังไม่ถูกนับ")
    expect(tagBannerText({ kind: "moved", tag: "m1" })).toBe("tag m1 ชี้ไปที่ commit ที่ยังไม่ได้ส่ง")
  })
})
