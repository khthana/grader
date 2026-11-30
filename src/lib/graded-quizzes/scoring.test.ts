import { describe, it, expect } from "vitest"
import { parseGradedQuizImport, type GradedQuestion, type GradedQuizContent } from "./import"
import { gradeAttempt, normalizeOutput, scoreAnswer } from "./scoring"
import w03 from "./fixtures/w03-quiz.json"

function w03Content(): GradedQuizContent {
  const parsed = parseGradedQuizImport(w03, { language: "cpp" })
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors))
  return parsed.quiz
}
const content = w03Content()
const question = (id: string) => content.sections.flatMap((s) => s.questions).find((q) => q.id === id)!
const lines = (...l: string[]) => l.join("\n") + "\n"

type Trace = Extract<GradedQuestion, { type: "trace" }>
const withFloor = (q: GradedQuestion, floor: number): Trace => {
  if (q.type !== "trace") throw new Error("not a trace")
  return { ...q, scoring: { ...q.scoring, floor } }
}

// Appendix A, W3 A1 v1 — 2 points, 10 expected lines (quiz.md §5.2).
const A1_ANSWERS = [
  ["all 10 lines right", lines("+a", "+b", "+c", "-c", "-b", "+d", "-d", "caught e", "end", "-a")],
  ["-d forgotten (9 lines)", lines("+a", "+b", "+c", "-c", "-b", "+d", "caught e", "end", "-a")],
  ["-c and -b swapped", lines("+a", "+b", "+c", "-b", "-c", "+d", "-d", "caught e", "end", "-a")],
  [
    "+e, after e, -e added (13 lines)",
    lines("+a", "+b", "+c", "-c", "-b", "+d", "-d", "+e", "after e", "-e", "caught e", "end", "-a"),
  ],
  ["only main's cout", lines("caught e", "end")],
] as const

describe("scoreAnswer — trace (quiz.md §5)", () => {
  it.each([
    [0, [2, 1.5, 1.5, 1.5, 0]],
    [0.5, [2, 1.5, 1.5, 1, 0]],
  ])("A1's five answers with floor %s", (floor, expected) => {
    const q = withFloor(question("A1"), floor)
    expect(A1_ANSWERS.map(([, answer]) => scoreAnswer(q, "v1", answer).points)).toEqual(expected)
  })

  it("A2 with first / second swapped scores 1 (default floor and round)", () => {
    const a2: GradedQuestion = {
      ...withFloor(question("A1"), 0.5),
      id: "A2",
      variants: [{ id: "v1", code: "", stdin: "", expected: lines("+x", "-x", "+x", "-x", "+f", "+s", "box", "~box", "-s", "-f") }],
    }
    const swapped = lines("+x", "-x", "+x", "-x", "+s", "+f", "box", "~box", "-f", "-s")
    expect(scoreAnswer(a2, "v1", swapped).points).toBe(1)
  })

  it("scores extra spaces, blank lines between and \\r\\n the same as the clean answer", () => {
    const q = question("A1")
    const clean = A1_ANSWERS[1][1]
    const messy = "  +a  \r\n+b\t\r\n\r\n+c\r\n-c   \r\n\n-b\r\n+d\r\ncaught   e\r\nend\r\n   -a\r\n\r\n"
    expect(scoreAnswer(q, "v1", messy)).toEqual(scoreAnswer(q, "v1", clean))
  })

  it("compares case-sensitively", () => {
    expect(normalizeOutput("Caught  E \r\n\n end")).toEqual(["Caught E", "end"])
  })

  it("scores the Variant the attempt was given", () => {
    const v2 = lines("+a", "+b", "+c", "-c", "-b", "caught d", "end", "-a")
    expect(scoreAnswer(question("A1"), "v2", v2).points).toBe(2)
    expect(scoreAnswer(question("A1"), "v1", v2).points).toBeLessThan(2)
  })

  it("keeps a line-by-line diff: matching, missing and extra lines in order", () => {
    const res = scoreAnswer(question("A1"), "v1", lines("+a", "+b", "+c", "-b", "-c", "+d", "-d", "caught e", "end", "-a"))
    expect(res.detail).toMatchObject({ type: "trace", variantId: "v1", matched: 9 })
    if (res.detail.type !== "trace") throw new Error("trace")
    expect(res.detail.diff.filter((l) => l.status !== "match")).toHaveLength(2)
    expect(res.detail.diff.map((l) => l.text)).toContain("-c")
  })

  it("exact gives all or nothing", () => {
    const q = question("A1")
    if (q.type !== "trace") throw new Error("trace")
    const exact: Trace = { ...q, scoring: { ...q.scoring, mode: "exact" } }
    expect(scoreAnswer(exact, "v1", A1_ANSWERS[0][1]).points).toBe(2)
    expect(scoreAnswer(exact, "v1", A1_ANSWERS[2][1]).points).toBe(0)
  })

  it("an unanswered trace scores 0", () => {
    expect(scoreAnswer(question("A1"), "v1", undefined)).toMatchObject({ points: 0, max: 2 })
  })
})

describe("scoreAnswer — fill, mcq, short", () => {
  it("fill scores each blank: several accepted answers, ignoreSpaces, trimmed, case-sensitive", () => {
    const b1b = question("B1b")
    expect(scoreAnswer(b1b, null, { w: "-Wreorder", fix: " 10 * n " }).points).toBe(1)
    expect(scoreAnswer(b1b, null, { w: " -Wreorder ", fix: "n*10" }).points).toBe(1)
    expect(scoreAnswer(b1b, null, { w: "-Wshadow", fix: "n * 10" }).points).toBe(0.5)
    expect(scoreAnswer(b1b, null, { w: "-wreorder", fix: "N*10" }).points).toBe(0)
    expect(scoreAnswer(b1b, null, { w: "-Wreorder" }).detail).toEqual({
      type: "fill",
      blanks: [
        { id: "w", correct: true, points: 0.5 },
        { id: "fix", correct: false, points: 0 },
      ],
    })
  })

  it("mcq compares the stable choice id — the letter a Student was shown plays no part", () => {
    expect(scoreAnswer(question("B1a"), null, "B")).toEqual({ points: 1, max: 1, detail: { type: "mcq", correct: true } })
    expect(scoreAnswer(question("B1a"), null, "A").points).toBe(0)
    expect(scoreAnswer(question("B1a"), null, undefined).points).toBe(0)
  })

  it("short is pending — staff score it; left blank it is 0, nothing to score", () => {
    expect(scoreAnswer(question("C3"), null, "ASan ไม่ตรวจ")).toEqual({ points: null, max: 1, detail: { type: "short" } })
    expect(scoreAnswer(question("C3"), null, "  ").points).toBe(0)
    expect(scoreAnswer(question("C3"), null, undefined).points).toBe(0)
  })
})

describe("gradeAttempt", () => {
  it("scores every question of the Version with the attempt's Variants and answers", () => {
    const scores = gradeAttempt(content, {
      variantMap: { A1: "v1" },
      answers: { A1: A1_ANSWERS[0][1], B1a: "B", B1b: { w: "-Wreorder", fix: "n*10" }, B2: "B", C3: "x" },
    })
    expect(scores.map((s) => [s.questionId, s.points, s.max])).toEqual([
      ["A1", 2, 2],
      ["B1a", 1, 1],
      ["B1b", 1, 1],
      ["B2", 0, 1],
      ["C3", null, 1],
    ])
  })
})
