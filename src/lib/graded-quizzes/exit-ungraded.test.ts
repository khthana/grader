// An Exit Ticket is never graded (#195): its short answers carry no score at
// all, whatever the file's `points`, are never pending and never queued for
// review; the total is out of the auto-scored questions only.
import { describe, expect, it } from "vitest"
import { parseGradedQuizImport, type GradedQuizContent } from "./import"
import { gradeAttempt, scoreTotals } from "./scoring"
import { shortQuestions } from "./grading-queue"
import exitTicket from "./fixtures/exit-ticket.json"
import w03 from "./fixtures/w03-quiz.json"

function parse(data: unknown): GradedQuizContent {
  const r = parseGradedQuizImport(data, { language: "cpp" })
  if (!r.ok) throw new Error(JSON.stringify(r.errors))
  return r.quiz
}

describe("Exit Ticket short answers are not scored (#195)", () => {
  const exit = parse(exitTicket)
  const e2 = exit.sections[0].questions.find((q) => q.id === "E2")!

  it("the parser marks them not scored with 0 points, so the full score is E1 only", () => {
    expect(e2).toMatchObject({ type: "short", points: 0, notScored: true })
    expect(exit.maxScore).toBe(1)
  })

  it("an answered short is 0 of 0 and never pending; the total is out of E1", () => {
    const scores = gradeAttempt(exit, { variantMap: {}, answers: { E1: "B", E2: "เพราะเป็น undefined behavior" } })
    expect(scores.find((s) => s.questionId === "E2")).toMatchObject({ points: 0, max: 0 })
    expect(scoreTotals(scores)).toEqual({ earned: 1, max: 1, pending: 0 })
  })

  it("has no short question to review", () => {
    expect(shortQuestions(exit)).toEqual([])
  })

  it("a Quiz's short answers are unchanged: scored, pending until reviewed, queued", () => {
    const quiz = parse(w03)
    const short = quiz.sections.flatMap((s) => s.questions).find((q) => q.type === "short")!
    expect(short.points).toBeGreaterThan(0)
    expect("notScored" in short).toBe(false)
    expect(shortQuestions(quiz).length).toBeGreaterThan(0)
  })
})
