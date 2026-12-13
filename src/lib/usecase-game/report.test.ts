import { describe, it, expect } from "vitest"
import { buildGameReport } from "./report"
import type { GameCheck } from "./repository"

const roster = [{ userId: 1, sid: "6701", prefix: null, name: "Anna", studyGroup: null }]
const check = (over: Partial<GameCheck>): GameCheck => ({
  userId: 1,
  scenario: "clinic",
  level: 1,
  runNo: 1,
  checkNo: 1,
  checkedAt: "2026-06-01T09:00:00.000Z",
  receivedAt: "2026-06-01T09:00:00.000Z",
  passed: false,
  mistakes: [],
  revealsUsed: 0,
  ...over,
})

describe("buildGameReport (#14)", () => {
  it("takes the first passing run even when a later run arrived first and did better", () => {
    const report = buildGameReport(roster, [
      check({ runNo: 2, checkNo: 1, passed: true }),
      check({ runNo: 1, checkNo: 1 }),
      check({ runNo: 1, checkNo: 2, passed: true, revealsUsed: 2 }),
    ])
    expect(report.students[0].results.clinic).toEqual({ passed: true, checks: 2, reveals: 2, replays: 1, checksMade: 3 })
  })

  it("names a spot by the label the game sent last", () => {
    const spot = (label: string) => ({ spot: "piece:btn", kind: "extra" as const, label })
    const report = buildGameReport(roster, [check({ mistakes: [spot("ปุ่ม")] }), check({ checkNo: 2, mistakes: [spot("กดปุ่มยืนยัน")] })])
    expect(report.mistakes).toEqual([{ scenario: "clinic", spot: "piece:btn", label: "กดปุ่มยืนยัน", students: 1, times: 2 }])
  })
})
