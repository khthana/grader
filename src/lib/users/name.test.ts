import { describe, it, expect } from "vitest"
import { fullName, resolveNameFields } from "./name"

describe("resolveNameFields", () => {
  it("uses the structured Thai name when present", () => {
    expect(resolveNameFields({ firstNameTh: "สมชาย", lastNameTh: "ใจดี", name: "ignored" })).toEqual({
      firstNameTh: "สมชาย",
      lastNameTh: "ใจดี",
    })
  })

  it("falls back to splitting the display name when structured fields are missing", () => {
    expect(resolveNameFields({ firstNameTh: null, lastNameTh: null, name: "นักศึกษา คนที่ 3" })).toEqual({
      firstNameTh: "นักศึกษา",
      lastNameTh: "คนที่ 3",
    })
  })

  it("puts a single-word display name in the first-name field", () => {
    expect(resolveNameFields({ name: "Admin" })).toEqual({ firstNameTh: "Admin", lastNameTh: "" })
  })

  it("returns empty fields when nothing is available", () => {
    expect(resolveNameFields({})).toEqual({ firstNameTh: "", lastNameTh: "" })
  })
})

// Full Name (#129): the Title written straight onto the name, no space.
describe("fullName", () => {
  it.each([
    [{ title: "นาย", name: "สมชาย ใจดี" }, "นายสมชาย ใจดี"],
    [{ title: "ผศ.ดร.", name: "สมศรี รักเรียน" }, "ผศ.ดร.สมศรี รักเรียน"],
    [{ title: null, name: "สมชาย ใจดี" }, "สมชาย ใจดี"],
    [{ name: "สมชาย ใจดี" }, "สมชาย ใจดี"],
    [{ title: "", name: "สมชาย ใจดี" }, "สมชาย ใจดี"],
    [{ title: "   ", name: "สมชาย ใจดี" }, "สมชาย ใจดี"],
    [{ title: " นางสาว ", name: "สมหญิง ดีใจ" }, "นางสาวสมหญิง ดีใจ"],
  ])("%j → %s", (person, expected) => {
    expect(fullName(person)).toBe(expected)
  })
})
