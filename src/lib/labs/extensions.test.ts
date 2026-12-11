import { describe, expect, it } from "vitest"
import {
  effectiveExtension,
  effectiveExtensions,
  extensionOpenRefused,
  labWindowFor,
  mergeLabExtension,
  type LabExtension,
  type TeamExtension,
  type WindowTimes,
} from "./extensions"
import { labWindowState, type LabWindow } from "./windows"

const now = new Date("2026-12-02T10:00:00.000Z")
const h = (hours: number) => new Date(now.getTime() + hours * 3_600_000)

const group: LabWindow = { groupKey: "A", opensAt: h(-48), dueAt: h(-24), closesAt: h(-1) }
const ext = (over: Partial<LabExtension> = {}): LabExtension => ({
  userId: 7,
  opensAt: h(-2),
  dueAt: h(24),
  closesAt: h(48),
  reason: "ลาป่วย",
  ...over,
})

describe("labWindowFor — an Extension replaces the Group's window", () => {
  it("no Extension: the Group's window", () => {
    expect(labWindowFor(group, null)).toEqual({ source: "group", window: group })
  })

  it("an Extension: its own times, under the Group's key", () => {
    const { source, window } = labWindowFor(group, ext())
    expect(source).toBe("extension")
    expect(window).toEqual({ groupKey: "A", opensAt: h(-2), dueAt: h(24), closesAt: h(48) })
  })

  it("after the Group's Close Date but before the Extension's: still takes submissions", () => {
    expect(labWindowState(group, now)).toBe("closed")
    expect(labWindowState(labWindowFor(group, ext()).window, now)).toBe("open")
  })

  it("an Extension opening after the Group's: not open yet, though the Group's is", () => {
    const open: LabWindow = { groupKey: "A", opensAt: h(-1), dueAt: h(5), closesAt: h(6) }
    expect(labWindowState(labWindowFor(open, ext({ opensAt: h(2) })).window, now)).toBe("not-open")
  })

  it("an Extension opening before the Group's: open while the Group's is still not", () => {
    const later: LabWindow = { groupKey: "A", opensAt: h(24), dueAt: h(30), closesAt: h(40) }
    expect(labWindowState(labWindowFor(later, ext({ opensAt: h(-1) })).window, now)).toBe("open")
  })

  it("an Extension with no Group window at all (ไม่ระบุกลุ่ม not scheduled)", () => {
    expect(labWindowFor(null, ext()).window).toEqual({ groupKey: "", opensAt: h(-2), dueAt: h(24), closesAt: h(48) })
  })

  it("past the Extension's Due Date: late", () => {
    expect(labWindowState(labWindowFor(group, ext({ dueAt: h(-1) })).window, now)).toBe("late")
  })
})

describe("mergeLabExtension", () => {
  const ctx = { stored: null, now }
  const body = { opensAt: h(-1).toISOString(), dueAt: h(24).toISOString(), closesAt: h(48).toISOString(), reason: " ลาป่วย " }

  it("a new Extension: the three times + the trimmed reason", () => {
    expect(mergeLabExtension(body, ctx)).toEqual({
      ok: true,
      extension: { opensAt: h(-1), dueAt: h(24), closesAt: h(48), reason: "ลาป่วย" },
    })
  })

  it('"now" is the server clock; a Due Date may be left out (never late)', () => {
    const r = mergeLabExtension({ ...body, opensAt: "now", dueAt: null }, ctx)
    expect(r).toMatchObject({ ok: true, extension: { opensAt: now, dueAt: null } })
  })

  it("a reason is required", () => {
    expect(mergeLabExtension({ ...body, reason: "  " }, ctx)).toEqual({ ok: false, error: expect.stringContaining("เหตุผล") })
    expect(mergeLabExtension({ ...body, reason: undefined }, ctx)).toMatchObject({ ok: false })
    expect(mergeLabExtension({ ...body, reason: "x".repeat(501) }, ctx)).toMatchObject({ ok: false })
  })

  it("an opening and a Close Date are required", () => {
    expect(mergeLabExtension({ ...body, opensAt: null }, ctx)).toMatchObject({ ok: false })
    expect(mergeLabExtension({ ...body, closesAt: undefined }, ctx)).toMatchObject({ ok: false })
  })

  it("the times keep the Lab Window order", () => {
    expect(mergeLabExtension({ ...body, dueAt: h(-5).toISOString() }, ctx)).toMatchObject({ ok: false })
    expect(mergeLabExtension({ ...body, closesAt: h(10).toISOString() }, ctx)).toMatchObject({ ok: false })
  })

  it("an edit keeps what it omits, the reason included", () => {
    const stored = ext()
    expect(mergeLabExtension({ closesAt: h(72).toISOString() }, { stored, now })).toEqual({
      ok: true,
      extension: { opensAt: stored.opensAt, dueAt: stored.dueAt, closesAt: h(72), reason: "ลาป่วย" },
    })
  })

  it("a bad body or a bad time is an error", () => {
    expect(mergeLabExtension(null, ctx)).toMatchObject({ ok: false })
    expect(mergeLabExtension({ ...body, dueAt: "soon" }, ctx)).toMatchObject({ ok: false })
    expect(mergeLabExtension({ ...body, reason: 5 }, ctx)).toMatchObject({ ok: false })
  })
})

describe("extensionOpenRefused — the Fixtures gate", () => {
  const next = { opensAt: h(-1), dueAt: h(24), closesAt: h(48), reason: "x" }

  it("a new Extension on a Version whose Fixtures haven't passed", () => {
    expect(extensionOpenRefused({ fixturesStatus: "failed", recheckStatus: null }, null, next, now)).toBe(true)
    expect(extensionOpenRefused({ fixturesStatus: "pending", recheckStatus: null }, null, next, now)).toBe(true)
    expect(extensionOpenRefused({ fixturesStatus: "passed", recheckStatus: null }, null, next, now)).toBe(false)
  })

  it("moving only its Close Date earlier is never refused", () => {
    const stored = ext({ opensAt: next.opensAt })
    expect(extensionOpenRefused({ fixturesStatus: "failed", recheckStatus: null }, stored, { ...next, closesAt: h(30) }, now)).toBe(false)
  })

  it("reopening a closed Extension is", () => {
    const stored = ext({ opensAt: h(-10), dueAt: h(-5), closesAt: h(-3) })
    expect(extensionOpenRefused({ fixturesStatus: "failed", recheckStatus: null }, stored, { ...stored, closesAt: h(5) }, now)).toBe(true)
  })
})

describe("a Team's Extension (#218)", () => {
  const at = (h: number) => new Date(now.getTime() + h * 3_600_000)
  const own = (userId: number): LabExtension => ({ userId, opensAt: at(-1), dueAt: null, closesAt: at(1), reason: "own" })
  const team: TeamExtension = { teamId: 7, opensAt: at(-2), dueAt: at(2), closesAt: at(3), reason: "team" }

  it("the Team's wins over a member's own; either alone stands", () => {
    expect(effectiveExtension<WindowTimes>(own(1), team)).toBe(team)
    expect(effectiveExtension(own(1), null)).toEqual(own(1))
    expect(effectiveExtension(null, null)).toBeNull()
  })

  it("every member of a Team with one takes it; other Students keep their own", () => {
    const map = effectiveExtensions(
      new Map([
        [1, own(1)],
        [3, own(3)],
      ]),
      new Map([[7, team]]),
      [
        { id: 7, members: [{ userId: 1 }, { userId: 2 }] },
        { id: 8, members: [{ userId: 3 }] },
      ]
    )
    expect(map.get(1)).toBe(team)
    expect(map.get(2)).toBe(team)
    expect(map.get(3)).toEqual(own(3))
    expect(map.has(4)).toBe(false)
  })
})
