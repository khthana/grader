import { describe, expect, it } from "vitest"
import { countedByStudent } from "./counted"

const sub = (id: number, userId: number, submittedAt: string) => ({ id, userId, submittedAt })

describe("Counted Submission (#223)", () => {
  const subs = [
    sub(1, 10, "2026-12-01T08:00:00Z"),
    sub(2, 20, "2026-12-01T08:05:00Z"),
    sub(3, 10, "2026-12-01T09:00:00Z"),
    sub(4, 10, "2026-12-01T08:30:00Z"),
  ]

  it("gives each Student one row: their latest Submission, with the rest newest first", () => {
    const rows = countedByStudent(subs)
    expect(rows).toHaveLength(2)
    const a = rows.find((r) => r.counted.userId === 10)!
    expect(a.counted.id).toBe(3)
    expect(a.history.map((s) => s.id)).toEqual([3, 4, 1])
    expect(rows.find((r) => r.counted.userId === 20)!.history.map((s) => s.id)).toEqual([2])
  })

  it("breaks a tie on the same instant by the later id", () => {
    const tied = [sub(7, 10, "2026-12-01T08:00:00Z"), sub(8, 10, "2026-12-01T08:00:00Z")]
    expect(countedByStudent(tied)[0].counted.id).toBe(8)
  })

  it("returns nothing for no Submissions", () => {
    expect(countedByStudent([])).toEqual([])
  })
})
