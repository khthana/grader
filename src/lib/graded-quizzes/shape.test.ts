import { describe, it, expect } from "vitest"
import { parseGradedQuizImport, type GradedQuestion, type GradedQuizContent } from "./import"
import { FIELD_ROLES, gradingNeedsVerify, sameShape } from "./shape"
import w03 from "./fixtures/w03-quiz.json"

function w03Content(): GradedQuizContent {
  const parsed = parseGradedQuizImport(w03, { language: "cpp" })
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors))
  return parsed.quiz
}

/** A copy of the W03 file with one question changed. */
function withQuestion(id: string, change: (q: GradedQuestion) => GradedQuestion): GradedQuizContent {
  const c = w03Content()
  return { ...c, sections: c.sections.map((s) => ({ ...s, questions: s.questions.map((q) => (q.id === id ? change(q) : q)) })) }
}
const as = <T extends GradedQuestion["type"]>(q: GradedQuestion, type: T) => {
  if (q.type !== type) throw new Error(`${q.id} is not ${type}`)
  return q as Extract<GradedQuestion, { type: T }>
}

describe("FIELD_ROLES — every field is shape or grading (PRD: Shape comparison)", () => {
  // Walk every object in the parsed W03 file: each key must be classified.
  const content = w03Content()
  for (const q of content.sections.flatMap((s) => s.questions)) {
    it(`classifies every field of ${q.id} (${q.type})`, () => {
      const roles = { ...FIELD_ROLES.question, ...FIELD_ROLES[q.type] } as Record<string, unknown>
      for (const key of Object.keys(q)) expect(roles[key], `${q.type}.${key}`).toBeDefined()
      const nested: [string, Record<string, unknown>[]][] = [
        ["choice", q.type === "mcq" ? (q.choices as unknown as Record<string, unknown>[]) : []],
        ["variant", q.type === "trace" ? (q.variants as unknown as Record<string, unknown>[]) : []],
        ["blank", q.type === "fill" ? (q.blanks as unknown as Record<string, unknown>[]) : []],
      ]
      for (const [kind, items] of nested) {
        const nestedRoles = FIELD_ROLES[kind as "choice" | "variant" | "blank"] as Record<string, unknown>
        for (const item of items) for (const key of Object.keys(item)) expect(nestedRoles[key], `${kind}.${key}`).toBeDefined()
      }
    })
  }

  it("matches the PRD's lists", () => {
    expect(FIELD_ROLES.question).toMatchObject({ id: "shape", type: "shape", prompt: "shape", code: "shape", points: "grading", feedback: "grading" })
    expect(FIELD_ROLES.choice).toEqual({ id: "shape", text: "shape", correct: "grading" })
    expect(FIELD_ROLES.variant).toEqual({ id: "shape", code: "shape", stdin: "shape", expected: "grading" })
    expect(FIELD_ROLES.blank).toEqual({
      id: "shape",
      kind: "shape",
      options: "shape",
      answers: "grading",
      ignoreSpaces: "grading",
      points: "grading",
    })
    expect(FIELD_ROLES.trace.scoring).toBe("grading")
    expect(FIELD_ROLES.short).toMatchObject({ rubric: "grading", sample: "grading" })
    expect(FIELD_ROLES.mcq.verify).toBe("grading")
  })
})

describe("sameShape", () => {
  it("the same file has the same shape", () => {
    expect(sameShape(w03Content(), w03Content())).toEqual([])
  })

  const grading: [string, () => GradedQuizContent][] = [
    ["the correct choice", () => withQuestion("B2", (q) => ({ ...as(q, "mcq"), choices: as(q, "mcq").choices.map((c) => ({ ...c, correct: !c.correct && c.id === "A" ? true : c.id === "A" })) }))],
    ["accepted fill answers", () => withQuestion("B1b", (q) => ({ ...as(q, "fill"), blanks: as(q, "fill").blanks.map((b) => ({ ...b, answers: [...b.answers, "x"], ignoreSpaces: !b.ignoreSpaces, points: b.points })) }))],
    ["a trace's expected output", () => withQuestion("A1", (q) => ({ ...as(q, "trace"), variants: as(q, "trace").variants.map((v) => ({ ...v, expected: v.expected + "x\n" })) }))],
    ["points and scoring", () => withQuestion("A1", (q) => ({ ...as(q, "trace"), points: 3, scoring: { mode: "exact", floor: 0, round: 1 } }))],
    ["feedback", () => withQuestion("B1a", (q) => ({ ...q, feedback: "ใหม่" }))],
    ["rubric and sample", () => withQuestion("C3", (q) => ({ ...as(q, "short"), rubric: [{ id: "r1", text: "ใหม่", points: q.points }], sample: "ใหม่" }))],
    ["an mcq's verify", () => withQuestion("B2", (q) => ({ ...as(q, "mcq"), verify: null }))],
  ]
  it.each(grading)("a grading change (%s) keeps the shape", (_label, make) => {
    expect(sameShape(w03Content(), make())).toEqual([])
  })

  const shape: [string, () => GradedQuizContent, string][] = [
    ["the prompt", () => withQuestion("B1a", (q) => ({ ...q, prompt: q.prompt + "?" })), "B1a"],
    ["a choice's text", () => withQuestion("B2", (q) => ({ ...as(q, "mcq"), choices: as(q, "mcq").choices.map((c, i) => (i === 0 ? { ...c, text: c.text + "!" } : c)) })), "B2"],
    ["the number of choices", () => withQuestion("B2", (q) => ({ ...as(q, "mcq"), choices: as(q, "mcq").choices.slice(0, -1) })), "B2"],
    ["a variant id", () => withQuestion("A1", (q) => ({ ...as(q, "trace"), variants: as(q, "trace").variants.map((v, i) => (i === 0 ? { ...v, id: "zz" } : v)) })), "A1"],
    ["a variant's code", () => withQuestion("A1", (q) => ({ ...as(q, "trace"), variants: as(q, "trace").variants.map((v) => ({ ...v, code: v.code + "\n" })) })), "A1"],
    ["a blank's options", () => withQuestion("B1b", (q) => ({ ...as(q, "fill"), blanks: as(q, "fill").blanks.map((b) => ({ ...b, options: [...b.options, "new"] })) })), "B1b"],
    ["the question's code", () => withQuestion("B1a", (q) => ({ ...q, code: "int main() {}" })), "B1a"],
    ["a short answer's maxChars", () => withQuestion("C3", (q) => ({ ...as(q, "short"), maxChars: 5 })), "C3"],
  ]
  it.each(shape)("a shape change (%s) names the question", (_label, make, id) => {
    const changes = sameShape(w03Content(), make())
    expect(changes).toHaveLength(1)
    expect(changes[0].path).toBe(id)
  })

  it("a question removed, added or moved to another section changes the shape", () => {
    const c = w03Content()
    const removed = { ...c, sections: c.sections.map((s) => ({ ...s, questions: s.questions.filter((q) => q.id !== "B2") })) }
    expect(sameShape(c, removed).map((x) => x.path)).toContain("B2")
    expect(sameShape(removed, c).map((x) => x.path)).toContain("B2")
    const moved = {
      ...c,
      sections: c.sections.map((s) =>
        s.id === "A" ? { ...s, questions: [...s.questions, c.sections[1].questions[0]] } : s.id === "B" ? { ...s, questions: s.questions.slice(1) } : s
      ),
    }
    expect(sameShape(c, moved).length).toBeGreaterThan(0)
  })

  it("the quiz's title, description, time and shuffle are free to change", () => {
    const c = w03Content()
    expect(sameShape(c, { ...c, title: "x", description: "y", timeLimitMin: 99, shuffle: { sections: false, questions: true, choices: false } })).toEqual([])
  })
})

describe("gradingNeedsVerify — a change that touches `expected` or `verify` (or the flags) needs the Verifier again", () => {
  it.each([
    ["nothing", (c: GradedQuizContent) => c, false],
    ["feedback only", () => withQuestion("A1", (q) => ({ ...q, feedback: "x" })), false],
    ["points only", () => withQuestion("B2", (q) => ({ ...q, points: 9 })), false],
    ["a trace's expected", () => withQuestion("A1", (q) => ({ ...as(q, "trace"), variants: as(q, "trace").variants.map((v) => ({ ...v, expected: "x\n" })) })), true],
    ["an mcq's verify", () => withQuestion("B2", (q) => ({ ...as(q, "mcq"), verify: null })), true],
    ["the compiler flags", (c: GradedQuizContent) => ({ ...c, language: c.language && { ...c.language, flags: c.language.flags + " -O1" } }), true],
  ] as [string, (c: GradedQuizContent) => GradedQuizContent, boolean][])("%s → %s", (_label, make, expected) => {
    expect(gradingNeedsVerify(w03Content(), make(w03Content()))).toBe(expected)
  })
})
