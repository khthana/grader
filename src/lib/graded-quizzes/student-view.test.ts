import { describe, it, expect } from "vitest"
import { parseGradedQuizImport, type GradedQuizContent } from "./import"
import { ANSWER_KEY_FIELDS, attemptForStudent, firstVariantMap, sectionsForStudent } from "./student-view"
import w03 from "./fixtures/w03-quiz.json"

function w03Content(): GradedQuizContent {
  const parsed = parseGradedQuizImport(w03, { language: "cpp" })
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors))
  return parsed.quiz
}

/** Every key at every level of a JSON value. */
function allKeys(v: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(v)) v.forEach((x) => allKeys(x, out))
  else if (typeof v === "object" && v !== null) {
    for (const [k, x] of Object.entries(v)) {
      out.add(k)
      allKeys(x, out)
    }
  }
  return out
}

describe("Student View of a Graded Quiz before Result Release (#136)", () => {
  const content = w03Content()
  const sections = sectionsForStudent(content, firstVariantMap(content))
  const questions = sections.flatMap((s) => s.questions)

  it("carries no answer-key field at any level of the JSON", () => {
    expect(ANSWER_KEY_FIELDS).toEqual(["correct", "expected", "answer", "answers", "feedback", "rubric", "sample", "verify", "scoring"])
    const keys = allKeys(JSON.parse(JSON.stringify(sections)))
    for (const field of ANSWER_KEY_FIELDS) expect(keys.has(field), field).toBe(false)
  })

  it("keeps the sections and questions in file order", () => {
    expect(sections.map((s) => s.id)).toEqual(["A", "B", "C"])
    expect(questions.map((q) => q.id)).toEqual(["A1", "B1a", "B1b", "B2", "C3"])
  })

  it("shows a trace question the code of its variant, not the others'", () => {
    const a1 = questions.find((q) => q.id === "A1")!
    expect(a1).toMatchObject({ type: "trace", points: 2, stdin: "" })
    expect(a1.code).toContain('T e("e", -1)')
    const v2 = sectionsForStudent(content, { A1: "v2" }).flatMap((s) => s.questions).find((q) => q.id === "A1")!
    expect(v2.code).toContain('T d("d", -4)')
  })

  it("shows a trace question nothing when its variant is unknown (fails closed)", () => {
    const shown = sectionsForStudent(content, { A1: "nope" }).flatMap((s) => s.questions)
    expect(shown.map((q) => q.id)).not.toContain("A1")
  })

  it("gives mcq choices as { id, letter, text } in file order", () => {
    const b1a = questions.find((q) => q.id === "B1a")!
    expect(b1a.type === "mcq" && b1a.choices.map((c) => [c.id, c.letter])).toEqual([
      ["A", "A"],
      ["B", "B"],
      ["C", "C"],
      ["D", "D"],
    ])
    expect(b1a.code).toContain("class Stock")
  })

  it("gives a fill question its template and blanks without answers", () => {
    const b1b = questions.find((q) => q.id === "B1b")!
    expect(b1b.type === "fill" && b1b.blanks).toEqual([
      { id: "w", kind: "select", options: ["-Wreorder", "-Wshadow", "-Wconversion", "-Wunused-variable"] },
      { id: "fix", kind: "text", options: [] },
    ])
  })

  it("gives a short question its character limit", () => {
    const c3 = questions.find((q) => q.id === "C3")!
    expect(c3.type).toBe("short")
    expect(c3).toHaveProperty("maxChars")
  })
})

describe("attemptForStudent — the Student's own attempt before Result Release", () => {
  const content = w03Content()
  const base = {
    startedAt: new Date("2026-12-01T09:00:00Z"),
    deadlineAt: new Date("2026-12-01T09:20:00Z"),
    variantMap: firstVariantMap(content),
    answers: { B1a: "B", B1b: { w: "-Wreorder" } },
  }
  const running = { ...base, submittedAt: null, submitReason: null }

  it("while running: the questions, the saved answers as responses and the server deadline", () => {
    const view = attemptForStudent(content, running, new Date("2026-12-01T09:05:00Z"))
    expect(view).toMatchObject({
      startedAt: "2026-12-01T09:00:00.000Z",
      deadlineAt: "2026-12-01T09:20:00.000Z",
      submitted: false,
      submitReason: null,
      responses: { B1a: "B", B1b: { w: "-Wreorder" } },
    })
    expect(view.sections).toHaveLength(3)
    const keys = allKeys(JSON.parse(JSON.stringify(view)))
    for (const field of ANSWER_KEY_FIELDS) expect(keys.has(field), field).toBe(false)
  })

  it("once submitted (or timed out): only the status — no questions, no answers, no score", () => {
    const timedOut = attemptForStudent(content, running, new Date("2026-12-01T09:21:00Z"))
    expect(timedOut).toEqual({
      startedAt: "2026-12-01T09:00:00.000Z",
      deadlineAt: "2026-12-01T09:20:00.000Z",
      submitted: true,
      submitReason: "timeout",
      submittedAt: "2026-12-01T09:20:00.000Z",
      sections: [],
      responses: {},
    })
  })
})
