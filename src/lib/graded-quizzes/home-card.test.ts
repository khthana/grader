import { describe, it, expect } from "vitest"
import { homeCards } from "./home-card"
import type { StudentGradedQuizItem } from "./student-view"

const item = (over: Partial<StudentGradedQuizItem>): StudentGradedQuizItem => ({
  id: 1,
  kind: "exit",
  title: "Exit Ticket W01",
  description: "",
  weekNo: 1,
  timeLimitMin: 7,
  opensAt: "2026-12-03T09:00:00.000Z",
  closesAt: "2026-12-03T09:10:00.000Z",
  state: "open",
  status: "open",
  released: false,
  ...over,
})

describe("the course home's Exit Ticket cards (#197)", () => {
  it("one card per Exit Ticket whose window is open — whatever the Student did in it", () => {
    const items = [
      item({ id: 1 }),
      item({ id: 2, status: "in-progress" }),
      item({ id: 3, status: "submitted" }),
    ]
    expect(homeCards(items).map((q) => q.id)).toEqual([1, 2, 3])
  })

  it("none once the window closed", () => {
    expect(homeCards([item({ state: "closed", status: "missed" }), item({ state: "closed", status: "submitted" })])).toEqual([])
  })

  it("never a Quiz, even with its window open", () => {
    expect(homeCards([item({ kind: "quiz" })])).toEqual([])
  })
})
