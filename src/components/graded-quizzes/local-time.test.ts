import { describe, it, expect } from "vitest"
import { fromLocalInput, toLocalInput } from "./local-time"

describe("toLocalInput / fromLocalInput", () => {
  it("empty stays empty", () => {
    expect(toLocalInput(null)).toBe("")
    expect(toLocalInput(undefined)).toBe("")
    expect(fromLocalInput("")).toBeNull()
  })

  it("takes the Date a TIMESTAMPTZ is read as by pg, the same as its ISO string", () => {
    const at = new Date("2026-12-02T09:30:00.000Z")
    expect(toLocalInput(at)).toBe(toLocalInput(at.toISOString()))
    expect(toLocalInput(at)).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
  })

  it("round-trips through the input without moving the instant (local time, not UTC)", () => {
    const iso = "2026-12-02T09:30:00.000Z"
    expect(fromLocalInput(toLocalInput(iso))).toBe(iso)
    expect(fromLocalInput(toLocalInput(new Date(iso)))).toBe(iso)
  })
})

