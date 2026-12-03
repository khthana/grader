// The confirmation a Reset needs (#205) — one rule for the Graded Quiz, Pre/Post-test and Lab resets.
import { describe, expect, it } from "vitest"
import { RELEASED_REFUSAL, resetRefusal } from "./confirm"

const TITLE = "Exit Ticket ทดสอบ"
const nobody = { title: TITLE, released: false, students: [] }
const two = { title: TITLE, released: false, students: ["นายเอ", "นางสาวบี"] }

describe("resetRefusal", () => {
  it("nobody has an attempt — no title needed", () => {
    expect(resetRefusal(nobody, undefined)).toBeNull()
  })

  it("someone has — the title must be typed exactly (spaces around it forgiven)", () => {
    expect(resetRefusal(two, undefined)).toBe(`มีนักศึกษาทำแล้ว 2 คน — พิมพ์ชื่อ "${TITLE}" เพื่อยืนยัน`)
    expect(resetRefusal(two, "Exit Ticket")).not.toBeNull()
    expect(resetRefusal(two, ` ${TITLE} `)).toBeNull()
  })

  it("released results refuse it whatever was typed", () => {
    expect(resetRefusal({ ...two, released: true }, TITLE)).toBe(RELEASED_REFUSAL)
    expect(resetRefusal({ ...nobody, released: true }, undefined)).not.toBeNull()
  })
})
