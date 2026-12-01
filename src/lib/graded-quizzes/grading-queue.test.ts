import { describe, it, expect } from "vitest"
import { gradingQueue, shortQuestions } from "./grading-queue"
import { parseGradedQuizImport } from "./import"
import type { QuestionScore } from "./scoring"
import w03 from "./fixtures/w03-quiz.json"

const parsed = parseGradedQuizImport(w03, { language: "cpp" })
if (!parsed.ok) throw new Error("W3 fixture does not parse")
const content = parsed.quiz

const roster = [10, 11, 12, 13].map((userId) => ({
  userId,
  idCode: `6501${userId}`,
  title: "นาย",
  name: `คน${userId}`,
  groupKey: "1",
}))
const short = (points: number | null, review: QuestionScore["review"] = null): QuestionScore[] => [
  { questionId: "C3", points, max: 1, detail: { type: "short" }, review },
]
const reviewed = {
  rubricIds: ["r1"],
  points: 0.5,
  reason: "",
  comment: "ดี",
  reviewer: { id: 2, name: "TA" },
  reviewedAt: "2026-12-01T00:00:00.000Z",
}

describe("shortQuestions", () => {
  it("lists the short questions with their number in the Version, rubric and sample", () => {
    const qs = shortQuestions(content)
    expect(qs.map((q) => [q.id, q.no])).toEqual([["C3", 5]])
    expect(qs[0].rubric.length).toBeGreaterThan(0)
    expect(qs[0].sample).not.toBe("")
  })
})

describe("gradingQueue", () => {
  const question = shortQuestions(content)[0]
  const attempts = [
    { id: 3, userId: 12, answers: { C3: "<b>เพราะ</b>" } },
    { id: 1, userId: 10, answers: { C3: "ASan ไม่ดูค่า" } },
    { id: 2, userId: 11, answers: { C3: "   " } }, // blank — already 0, nothing to review
    { id: 4, userId: 13, answers: { C3: "ยังทำอยู่" } }, // not graded yet — no scores
  ]
  const scores = new Map<number, QuestionScore[]>([
    [1, short(null)],
    [2, short(0)],
    [3, short(0.5, reviewed)],
  ])

  it("every graded non-blank answer, by attempt — no names unless asked", () => {
    const q = gradingQueue({ question, attempts, scores, roster }, { showNames: false })
    expect(q.items.map((i) => [i.attemptId, i.answer])).toEqual([
      [1, "ASan ไม่ดูค่า"],
      [3, "<b>เพราะ</b>"],
    ])
    expect(q.items.every((i) => i.student === undefined)).toBe(true)
    expect(JSON.stringify(q)).not.toContain("คน1")
    expect(q).toMatchObject({ total: 2, remaining: 1 })
  })

  it("the review and its reviewer come with each reviewed answer", () => {
    const q = gradingQueue({ question, attempts, scores, roster }, { showNames: false })
    expect(q.items[0]).toMatchObject({ points: null, review: null })
    expect(q.items[1]).toMatchObject({ points: 0.5, review: { rubricIds: ["r1"], reviewer: { name: "TA" } } })
  })

  it("names on request", () => {
    const q = gradingQueue({ question, attempts, scores, roster }, { showNames: true })
    expect(q.items[0].student).toEqual({ userId: 10, idCode: "650110", name: "นายคน10" })
  })
})
