import { describe, it, expect } from "vitest"
import { mergeSittingWindowChanges, sittingWindowGrid, type SittingWindow } from "./windows"

const now = new Date("2026-12-01T09:00:00Z")
const at = (min: number) => new Date(now.getTime() + min * 60_000)
const groups = ["1", "2", ""]
let n = 0
const newCode = () => `c${++n}`

const stored: SittingWindow[] = [{ groupKey: "1", opensAt: at(-10), closesAt: at(50), accessCode: "1111" }]
const merge = (changes: unknown) => mergeSittingWindowChanges(changes, { stored, groups, now, newCode })

describe("mergeSittingWindowChanges — staff set a Group's Sitting Window (#136)", () => {
  it("opening now sets the open instant to the server clock and draws a new Access Code", () => {
    const r = merge([{ groupKey: "2", opensAt: "now" }])
    expect(r).toMatchObject({ ok: true, windows: [{ groupKey: "2", opensAt: now, closesAt: null }] })
    expect(r.ok && r.windows[0].accessCode).toMatch(/^c\d+$/)
  })

  it("reopening a window that was open draws a new code — last period's code no longer works", () => {
    const r = merge([{ groupKey: "1", opensAt: "now", closesAt: at(60) }])
    expect(r.ok && r.windows[0].accessCode).not.toBe("1111")
  })

  it("changing only the close keeps the code", () => {
    const r = merge([{ groupKey: "1", closesAt: "now" }])
    expect(r).toMatchObject({ ok: true, windows: [{ groupKey: "1", opensAt: at(-10), closesAt: now, accessCode: "1111" }] })
  })

  it("sending the same open instant again keeps the code", () => {
    const r = merge([{ groupKey: "1", opensAt: at(-10).toISOString(), closesAt: at(40).toISOString() }])
    expect(r.ok && r.windows[0].accessCode).toBe("1111")
  })

  it("a closed window opened again by moving its close later draws a new code", () => {
    const closed: SittingWindow[] = [{ groupKey: "1", opensAt: at(-60), closesAt: at(-5), accessCode: "1111" }]
    const r = mergeSittingWindowChanges([{ groupKey: "1", closesAt: at(30).toISOString() }], {
      stored: closed,
      groups,
      now,
      newCode,
    })
    expect(r.ok && r.windows[0].accessCode).toMatch(/^c\d+$/)
  })

  it("never draws the code the window just had — a reopened window's lockout count must start again", () => {
    const draws = ["1111", "1111", "5050"]
    const r = mergeSittingWindowChanges([{ groupKey: "1", opensAt: "now" }], {
      stored,
      groups,
      now,
      newCode: () => draws.shift()!,
    })
    expect(r.ok && r.windows[0].accessCode).toBe("5050")
  })

  it("clearing the open instant clears the code", () => {
    const r = merge([{ groupKey: "1", opensAt: null, closesAt: null }])
    expect(r).toMatchObject({ ok: true, windows: [{ groupKey: "1", opensAt: null, accessCode: null }] })
  })

  it("sets ไม่ระบุกลุ่ม like any Group", () => {
    expect(merge([{ groupKey: "", opensAt: at(5).toISOString(), closesAt: at(25).toISOString() }]).ok).toBe(true)
  })

  it.each([
    [[], "nothing to save"],
    [[{ groupKey: "9", opensAt: "now" }], "an unknown Group"],
    [[{ groupKey: "2", opensAt: "now" }, { groupKey: "2", closesAt: "now" }], "one Group twice"],
    [[{ groupKey: "2", opensAt: "yesterday" }], "a bad instant"],
    [[{ groupKey: "1", closesAt: at(-20).toISOString() }], "a close before the open"],
  ])("refuses %j (%s)", (changes) => {
    expect(merge(changes).ok).toBe(false)
  })
})

describe("sittingWindowGrid", () => {
  it("has a row per Group with its state and code, ไม่ระบุกลุ่ม last", () => {
    expect(sittingWindowGrid(groups, stored, now)).toEqual([
      { groupKey: "1", label: "กลุ่ม 1", opensAt: at(-10).toISOString(), closesAt: at(50).toISOString(), state: "open", accessCode: "1111" },
      { groupKey: "2", label: "กลุ่ม 2", opensAt: null, closesAt: null, state: "not-open", accessCode: null },
      { groupKey: "", label: "ไม่ระบุกลุ่ม", opensAt: null, closesAt: null, state: "not-open", accessCode: null },
    ])
  })
})
