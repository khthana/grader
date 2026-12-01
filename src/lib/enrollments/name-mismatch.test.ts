import { describe, it, expect } from "vitest"
import { nameMismatch } from "./name-mismatch"

const stored = {
  titleTh: "นาย",
  firstNameTh: "สมชาย",
  lastNameTh: "ใจดี",
  name: "สมชาย ใจดี",
}

describe("nameMismatch", () => {
  it("is null when first and last name match", () => {
    expect(nameMismatch(stored, { firstNameTh: "สมชาย", lastNameTh: "ใจดี" })).toBeNull()
  })

  it("ignores spaces around and runs of spaces inside", () => {
    expect(
      nameMismatch(
        { ...stored, lastNameTh: "ณ  อยุธยา", name: "สมชาย ณ  อยุธยา" },
        { firstNameTh: " สมชาย ", lastNameTh: "ณ อยุธยา  " }
      )
    ).toBeNull()
  })

  it("ignores the Title", () => {
    expect(
      nameMismatch(stored, { titleTh: "ด.ช.", firstNameTh: "สมชาย", lastNameTh: "ใจดี" })
    ).toBeNull()
  })

  it("reports a different first or last name with both full names", () => {
    expect(
      nameMismatch(stored, { titleTh: "นาย", firstNameTh: "สมชาย", lastNameTh: "ใจดีมาก" })
    ).toEqual({ stored: "นายสมชาย ใจดี", given: "นายสมชาย ใจดีมาก" })
    expect(nameMismatch(stored, { firstNameTh: "สมชัย", lastNameTh: "ใจดี" })).not.toBeNull()
  })

  it("reads a legacy User with only a display name through it", () => {
    const legacy = { titleTh: null, firstNameTh: null, lastNameTh: null, name: "สมชาย ใจดี" }
    expect(nameMismatch(legacy, { firstNameTh: "สมชาย", lastNameTh: "ใจดี" })).toBeNull()
    expect(nameMismatch(legacy, { firstNameTh: "สมชาย", lastNameTh: "ใจร้าย" })).toEqual({
      stored: "สมชาย ใจดี",
      given: "สมชาย ใจร้าย",
    })
  })
})
