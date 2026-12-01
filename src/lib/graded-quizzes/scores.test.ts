import { describe, expect, it } from "vitest"
import { buildGradedQuizSection } from "./scores"

const student = (userId: number) => ({ userId, idCode: `6${userId}`, title: null, name: `S${userId}` })
const quiz = (id: number, releasedAt: string | null, earned: [number, number | null][], max = 10) => ({
  id,
  title: `Q${id}`,
  weekNo: id,
  max,
  releasedAt,
  earned: new Map(earned),
})

describe("buildGradedQuizSection", () => {
  const settings = { scaleTo: 10, dropLowest: 1 }

  it("a column per released quiz; an unreleased one is neither shown nor counted", () => {
    const s = buildGradedQuizSection({
      settings,
      quizzes: [quiz(1, "2026-12-01T00:00:00Z", [[1, 8]]), quiz(2, null, [[1, 0]]), quiz(3, "2026-12-02T00:00:00Z", [[1, 6]])],
      students: [student(1)],
    })
    expect(s.quizzes.map((q) => q.id)).toEqual([1, 3])
    expect(s.students[0].scores).toEqual({ 1: 8, 3: 6 })
    expect(s.students[0].category).toBe(8) // 6/10 dropped
  })

  it("a Student with no counted attempt reads null and counts as 0% — dropped first", () => {
    const s = buildGradedQuizSection({
      settings,
      quizzes: [quiz(1, "2026-12-01T00:00:00Z", [[1, 9]]), quiz(2, "2026-12-01T00:00:00Z", [[2, 7]])],
      students: [student(1), student(2), student(3)],
    })
    expect(s.students.map((r) => [r.scores, r.category])).toEqual([
      [{ 1: 9, 2: null }, 9],
      [{ 1: null, 2: 7 }, 7],
      [{ 1: null, 2: null }, 0],
    ])
  })

  it("no released quiz: no columns, every Category Score 0", () => {
    const s = buildGradedQuizSection({ settings, quizzes: [quiz(1, null, [[1, 10]])], students: [student(1)] })
    expect(s.quizzes).toEqual([])
    expect(s.students[0]).toMatchObject({ scores: {}, category: 0 })
  })
})
