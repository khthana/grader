import { describe, it, expect } from "vitest"
import { editorAccess, taEditError, taPayload, taScoreError } from "./ta-edit"

// #228 — a TA may edit an I/O Problem's Test Cases, nothing else.

describe("taEditError", () => {
  it("accepts a body of Test Cases only, for an I/O Problem", () => {
    expect(taEditError({ testCases: [] }, "io")).toBeNull()
  })

  it("refuses any other field", () => {
    expect(taEditError({ testCases: [], title: "x" }, "io")).toBe("ผู้ช่วยสอนแก้ได้เฉพาะ test case")
    expect(taEditError({ dueAt: null }, "io")).toBe("ผู้ช่วยสอนแก้ได้เฉพาะ test case")
  })

  it("refuses a body without Test Cases", () => {
    expect(taEditError({}, "io")).toBe("ผู้ช่วยสอนแก้ได้เฉพาะ test case")
  })

  it("refuses a Unit Test Mode Problem", () => {
    expect(taEditError({ testCases: [] }, "unit")).toBe("ผู้ช่วยสอนแก้ได้เฉพาะ test case ของโจทย์แบบ I/O")
  })
})

describe("taEditError — a body that is not an object", () => {
  it("refuses null and arrays (never throws)", () => {
    expect(taEditError(null, "io")).toBe("ผู้ช่วยสอนแก้ได้เฉพาะ test case")
    expect(taEditError([], "io")).toBe("ผู้ช่วยสอนแก้ได้เฉพาะ test case")
  })
})

describe("taPayload", () => {
  it("keeps only the fields a TA may send", () => {
    expect(taPayload({ title: "x", testCases: [1], dueAt: null })).toEqual({ testCases: [1] })
  })
})

describe("editorAccess", () => {
  it("is manage for a manager, testCases for a TA of an I/O Problem, view otherwise", () => {
    expect(editorAccess(true, "unit")).toBe("manage")
    expect(editorAccess(false, "io")).toBe("testCases")
    expect(editorAccess(false, "unit")).toBe("view")
  })
})

describe("taScoreError", () => {
  it("keeps the Problem's max score as it was", () => {
    expect(taScoreError(10, 10)).toBeNull()
    expect(taScoreError(10, 12)).toBe("ผู้ช่วยสอนเปลี่ยนคะแนนเต็มของโจทย์ไม่ได้ — คะแนนรวมของ test case ต้องเท่ากับ 10 (ตอนนี้ 12)")
  })
})
