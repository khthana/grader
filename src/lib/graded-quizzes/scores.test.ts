import { describe, expect, it } from "vitest"
import { buildGradedQuizSection, isCategoryFinal } from "./scores"

const student = (userId: number) => ({ userId, idCode: `6${userId}`, title: null, name: `S${userId}` })
const quiz = (
  id: number,
  releasedAt: string | null,
  earned: [number, number | null][],
  max = 10,
  pending: [number, number][] = []
) => ({
  id,
  title: `Q${id}`,
  weekNo: id,
  max,
  releasedAt,
  earned: new Map(earned),
  pending: new Map(pending),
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

  it("short answers still waiting for review are counted per quiz; the Category Score isn't final until none is (#148)", () => {
    const s = buildGradedQuizSection({
      settings,
      quizzes: [
        quiz(1, "2026-12-01T00:00:00Z", [[1, 4], [2, 9]], 10, [[1, 2]]),
        quiz(2, "2026-12-01T00:00:00Z", [[1, 8], [2, 7]]),
        quiz(3, null, [[2, 1]], 10, [[2, 3]]), // unreleased — never counted
      ],
      students: [student(1), student(2), student(3)],
    })
    expect(s.students.map((r) => [r.pending, isCategoryFinal(r)])).toEqual([
      [{ 1: 2, 2: 0 }, false],
      [{ 1: 0, 2: 0 }, true],
      [{ 1: 0, 2: 0 }, true],
    ])
    // the formula is unchanged: the waiting answers count 0 meanwhile
    expect(s.students[0]).toMatchObject({ scores: { 1: 4, 2: 8 }, category: 8 })
  })

  it("no released quiz: no columns, every Category Score 0", () => {
    const s = buildGradedQuizSection({ settings, quizzes: [quiz(1, null, [[1, 10]])], students: [student(1)] })
    expect(s.quizzes).toEqual([])
    expect(s.students[0]).toMatchObject({ scores: {}, pending: {}, category: 0 })
    expect(isCategoryFinal(s.students[0])).toBe(true)
  })
})
