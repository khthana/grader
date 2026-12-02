import { describe, expect, it } from "vitest"
import { NO_GROUP } from "@/lib/quizzes/windows"
import { labOpenRefused, labWindowState, mergeLabWindowChanges, type LabWindow } from "./windows"

const at = (iso: string) => new Date(iso)
const now = at("2026-12-02T10:00:00Z")
const win = (w: Partial<LabWindow> = {}): LabWindow => ({
  groupKey: "1",
  opensAt: null,
  dueAt: null,
  closesAt: null,
  ...w,
})

describe("labWindowState", () => {
  it.each([
    ["no open instant", win(), "not-open"],
    ["opens later", win({ opensAt: at("2026-12-02T11:00:00Z") }), "not-open"],
    ["open, no deadlines", win({ opensAt: at("2026-12-02T09:00:00Z") }), "open"],
    ["open at the instant it opens", win({ opensAt: now }), "open"],
    [
      "before the Due Date",
      win({ opensAt: at("2026-12-02T09:00:00Z"), dueAt: at("2026-12-02T12:00:00Z"), closesAt: at("2026-12-02T13:00:00Z") }),
      "open",
    ],
    ["at the Due Date exactly", win({ opensAt: at("2026-12-02T09:00:00Z"), dueAt: now }), "open"],
    [
      "after the Due Date",
      win({ opensAt: at("2026-12-02T08:00:00Z"), dueAt: at("2026-12-02T09:00:00Z"), closesAt: at("2026-12-02T13:00:00Z") }),
      "late",
    ],
    ["after the Close Date", win({ opensAt: at("2026-12-02T08:00:00Z"), closesAt: at("2026-12-02T09:00:00Z") }), "closed"],
    ["a missing window", null, "not-open"],
  ] as const)("%s → %s", (_name, w, state) => {
    expect(labWindowState(w, now)).toBe(state)
  })
})

describe("mergeLabWindowChanges", () => {
  const groups = ["1", NO_GROUP]
  const merge = (changes: unknown, stored: LabWindow[] = []) => mergeLabWindowChanges(changes, { stored, groups, now })

  it("sets a Group's three instants, 'now' being the server clock", () => {
    const r = merge([{ groupKey: "1", opensAt: "now", dueAt: "2026-12-02T12:00:00Z", closesAt: "2026-12-02T13:00:00Z" }])
    expect(r).toEqual({
      ok: true,
      windows: [win({ opensAt: now, dueAt: at("2026-12-02T12:00:00Z"), closesAt: at("2026-12-02T13:00:00Z") })],
    })
  })

  it("keeps an omitted instant and clears a null one", () => {
    const stored = [win({ opensAt: now, dueAt: at("2026-12-02T12:00:00Z"), closesAt: at("2026-12-02T13:00:00Z") })]
    const r = merge([{ groupKey: "1", dueAt: null }], stored)
    expect(r).toEqual({ ok: true, windows: [win({ opensAt: now, closesAt: at("2026-12-02T13:00:00Z") })] })
  })

  it("takes ไม่ระบุกลุ่ม", () => {
    expect(merge([{ groupKey: NO_GROUP, opensAt: "now" }])).toMatchObject({ ok: true, windows: [{ groupKey: NO_GROUP }] })
  })

  it.each([
    ["nothing", [], "ไม่มีช่วงเวลาที่จะบันทึก"],
    ["an unknown Group", [{ groupKey: "9", opensAt: "now" }], "ไม่พบกลุ่มนี้ในรายวิชา"],
    ["a Group twice", [{ groupKey: "1" }, { groupKey: "1" }], "กลุ่ม 1 ซ้ำกัน"],
    ["a bad instant", [{ groupKey: "1", opensAt: "soon" }], "วันเวลาไม่ถูกต้อง"],
    [
      "a Due Date before it opens",
      [{ groupKey: "1", opensAt: "2026-12-02T12:00:00Z", dueAt: "2026-12-02T11:00:00Z" }],
      "กลุ่ม 1: กำหนดส่งต้องไม่ก่อนเวลาเปิด",
    ],
    [
      "a Close Date before the Due Date",
      [{ groupKey: "1", dueAt: "2026-12-02T12:00:00Z", closesAt: "2026-12-02T11:00:00Z" }],
      "กลุ่ม 1: เวลาปิดต้องไม่ก่อนกำหนดส่ง",
    ],
    [
      "a Close Date not after it opens",
      [{ groupKey: "1", opensAt: "2026-12-02T12:00:00Z", closesAt: "2026-12-02T12:00:00Z" }],
      "กลุ่ม 1: เวลาปิดต้องหลังเวลาเปิด",
    ],
  ])("refuses %s", (_name, changes, error) => {
    expect(merge(changes)).toEqual({ ok: false, error })
  })
})

describe("labOpenRefused", () => {
  const open = win({ opensAt: at("2026-12-02T09:00:00Z"), closesAt: at("2026-12-02T13:00:00Z") })
  const closed = win({ opensAt: at("2026-12-02T08:00:00Z"), closesAt: at("2026-12-02T09:00:00Z") })

  it.each([
    ["setting an open instant", [], [win({ opensAt: now })], true],
    ["scheduling one for later", [], [win({ opensAt: at("2026-12-03T09:00:00Z") })], true],
    ["moving the open instant", [open], [{ ...open, opensAt: at("2026-12-02T09:30:00Z") }], true],
    ["bringing a closed window back", [closed], [{ ...closed, closesAt: at("2026-12-02T15:00:00Z") }], true],
    ["closing an open window", [open], [{ ...open, closesAt: now }], false],
    ["moving only the Due Date", [open], [{ ...open, dueAt: at("2026-12-02T12:00:00Z") }], false],
    ["clearing the open instant", [open], [win()], false],
  ] as const)("on a Version not passed: %s → %s", (_name, stored, changed, refused) => {
    expect(labOpenRefused({ fixturesStatus: "pending", recheckStatus: null }, [...stored], [...changed], now)).toBe(refused)
    expect(labOpenRefused({ fixturesStatus: "failed", recheckStatus: null }, [...stored], [...changed], now)).toBe(refused)
    // A Version whose Fixtures passed opens anything.
    expect(labOpenRefused({ fixturesStatus: "passed", recheckStatus: null }, [...stored], [...changed], now)).toBe(false)
    // A re-check on a new Runner Identity (#166): failed refuses like failed Fixtures, pending doesn't.
    expect(labOpenRefused({ fixturesStatus: "passed", recheckStatus: "failed" }, [...stored], [...changed], now)).toBe(refused)
    expect(labOpenRefused({ fixturesStatus: "passed", recheckStatus: "pending" }, [...stored], [...changed], now)).toBe(false)
  })
})
