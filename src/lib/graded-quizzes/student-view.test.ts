import { describe, it, expect } from "vitest"
import { parseGradedQuizImport, type GradedQuizContent } from "./import"
import { ANSWER_KEY_FIELDS, attemptForStudent, resultFor, sectionsForStudent } from "./student-view"
import { gradeAttempt } from "./scoring"
import { drawAttempt, fileOrderDraw, type AttemptDraw } from "./randomize"
import w03 from "./fixtures/w03-quiz.json"
import exitTicket from "./fixtures/exit-ticket.json"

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
  const sections = sectionsForStudent(content, fileOrderDraw(content))
  const questions = sections.flatMap((s) => s.questions)
  const shownWith = (draw: Partial<AttemptDraw>) =>
    sectionsForStudent(content, { ...fileOrderDraw(content), ...draw }).flatMap((s) => s.questions)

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
    const v2 = shownWith({ variantMap: { A1: "v2" } }).find((q) => q.id === "A1")!
    expect(v2.code).toContain('T d("d", -4)')
  })

  it("shows a trace question nothing when its variant is unknown (fails closed)", () => {
    const shown = shownWith({ variantMap: { A1: "nope" } })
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

  it("shows the attempt's drawn order: questions inside a section, and choices lettered A, B, C as shown (#138)", () => {
    const drawn = sectionsForStudent(content, {
      ...fileOrderDraw(content),
      questionOrder: { B: ["B2", "B1a", "B1b"] },
      choiceOrder: { B1a: ["C", "A", "D", "B"] },
    })
    expect(drawn.map((s) => s.id)).toEqual(["A", "B", "C"])
    expect(drawn[1].questions.map((q) => q.id)).toEqual(["B2", "B1a", "B1b"])
    const b1a = drawn[1].questions[1]
    expect(b1a.type === "mcq" && b1a.choices.map((c) => [c.id, c.letter])).toEqual([
      ["C", "A"],
      ["A", "B"],
      ["D", "C"],
      ["B", "D"],
    ])
  })

  it("letters the choices a drawn attempt shows in the order it drew them", () => {
    const draw = drawAttempt(content, () => 0) // Fisher–Yates with 0: [A,B,C,D] → [B,C,D,A]
    const b1a = sectionsForStudent(content, draw)[1].questions[0]
    expect(b1a.type === "mcq" && b1a.choices.map((c) => `${c.letter}=${c.id}`)).toEqual(["A=B", "B=C", "C=D", "D=A"])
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
    ...fileOrderDraw(content),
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

describe("resultFor — the result of a graded attempt (#140)", () => {
  const content = w03Content()
  const attempt = {
    ...fileOrderDraw(content),
    answers: {
      A1: ["+a", "+b", "+c", "-c", "-b", "+d", "-d", "caught e", "end", "-a"].join("\n"),
      B1a: "A",
      B1b: { w: "-Wreorder", fix: "x" },
      C3: "ไม่รู้",
    },
  }
  const scores = gradeAttempt(content, attempt)
  const released = { releasedAt: "2026-12-02T00:00:00.000Z" }
  const notReleased = { releasedAt: null }
  const byId = (r: ReturnType<typeof resultFor>) =>
    new Map(r!.sections.flatMap((s) => s.questions).map((q) => [q.id, q]))

  it.each([
    ["a Student before release", { staff: false }, notReleased, false],
    ["a Student after release", { staff: false }, released, true],
    ["staff before release", { staff: true }, notReleased, true],
    ["staff after release", { staff: true }, released, true],
  ])("%s → %s", (_, viewer, quiz, sees) => {
    const result = resultFor(viewer, quiz, content, attempt, scores)
    if (!sees) return expect(result).toBeNull()
    expect(result).toMatchObject({ earned: 2.5, max: 6, pending: 1 })
    const q = byId(result)
    // mcq: their choice, the correct one's text (not its letter), the feedback
    expect(q.get("B1a")).toMatchObject({ answer: "A", earned: 0, key: { type: "mcq", correctChoiceId: "B" } })
    const b1aFile = content.sections[1].questions.find((x) => x.id === "B1a")!
    const correctText = b1aFile.type === "mcq" ? b1aFile.choices.find((c) => c.id === "B")!.text : ""
    expect(correctText).not.toBe("")
    expect(q.get("B1a")!.key).toHaveProperty("correctText", correctText)
    expect(q.get("B1a")!.feedback).not.toBe("")
    // fill: accepted answers and which blanks were right
    expect(q.get("B1b")).toMatchObject({
      earned: 0.5,
      key: {
        type: "fill",
        blanks: [
          { id: "w", accepted: ["-Wreorder"], correct: true },
          { id: "fix", accepted: ["n*10", "10*n"], correct: false },
        ],
      },
    })
    // trace: the diff against its Variant
    const a1 = q.get("A1")!
    expect(a1).toMatchObject({ earned: 2, key: { type: "trace" } })
    expect(a1.key.type === "trace" && a1.key.diff.every((l) => l.status === "match")).toBe(true)
    // short: pending; unanswered: nothing given, 0
    expect(q.get("C3")).toMatchObject({ answer: "ไม่รู้", earned: null, key: { type: "short" } })
    expect(q.get("B2")).toMatchObject({ answer: null, earned: 0 })
  })

  it("a reviewed short answer shows the rubric it earned and the comment — never the reason (#142)", () => {
    const review = {
      rubricIds: ["r1"],
      points: 0.75,
      reason: "ภายใน",
      comment: "ขาดเรื่องการแก้",
      reviewer: { id: 2, name: "TA" },
      reviewedAt: "2026-12-01T00:00:00.000Z",
    }
    const withReview = scores.map((s) => (s.questionId === "C3" ? { ...s, points: 0.75, review } : s))
    const result = resultFor({ staff: false }, released, content, attempt, withReview)!
    expect(result).toMatchObject({ earned: 3.25, pending: 0 })
    const c3 = byId(result).get("C3")!
    expect(c3.earned).toBe(0.75)
    expect(c3.key).toEqual({
      type: "short",
      reviewed: true,
      adjusted: true,
      rubric: [
        { id: "r1", text: expect.any(String), points: 0.5, earned: true },
        { id: "r2", text: expect.any(String), points: 0.5, earned: false },
      ],
      comment: "ขาดเรื่องการแก้",
    })
    expect(JSON.stringify(result)).not.toContain("ภายใน")
    expect(JSON.stringify(result)).not.toContain("reviewer")
    // Not reviewed yet: no rubric ticked, no comment.
    const pending = byId(resultFor({ staff: false }, released, content, attempt, scores)).get("C3")!
    expect(pending.key).toMatchObject({ type: "short", reviewed: false, adjusted: false, comment: "" })
    // Points that match the ticks aren't "adjusted".
    const plain = scores.map((s) => (s.questionId === "C3" ? { ...s, points: 0.5, review: { ...review, points: 0.5 } } : s))
    expect(byId(resultFor({ staff: false }, released, content, attempt, plain)).get("C3")!.key).toMatchObject({ adjusted: false })
  })

  it("is null before the attempt is graded, for anyone", () => {
    expect(resultFor({ staff: true }, released, content, attempt, [])).toBeNull()
  })

  it("shows the questions and choices in the order the attempt drew", () => {
    const drawn = { ...attempt, questionOrder: { B: ["B2", "B1a", "B1b"] }, choiceOrder: { B1a: ["C", "B", "A", "D"] } }
    const result = resultFor({ staff: false }, released, content, drawn, scores)!
    expect(result.sections[1].questions.map((q) => q.id)).toEqual(["B2", "B1a", "B1b"])
    const b1a = result.sections[1].questions[1]
    expect(b1a.type === "mcq" && b1a.choices.map((c) => `${c.letter}=${c.id}`)).toEqual(["A=C", "B=B", "C=A", "D=D"])
  })
})

describe("an Exit Ticket's short answer is not scored (#195)", () => {
  const parsed = parseGradedQuizImport(exitTicket, { language: "cpp" })
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors))
  const content = parsed.quiz
  const attempt = { ...fileOrderDraw(content), answers: { E1: "B", E2: "อ่านค่าที่ไม่ได้กำหนดเป็น UB" } }
  const scores = gradeAttempt(content, attempt)
  const e2 = (r: ReturnType<typeof resultFor>) => r!.sections.flatMap((s) => s.questions).find((q) => q.id === "E2")!

  it("X6: while sitting, the questions carry no answer-key field; E2 is shown as not scored", () => {
    const shown = sectionsForStudent(content, fileOrderDraw(content))
    const keys = allKeys(JSON.parse(JSON.stringify(shown)))
    for (const field of ANSWER_KEY_FIELDS) expect(keys.has(field), field).toBe(false)
    expect(shown[0].questions.find((q) => q.id === "E2")).toMatchObject({ type: "short", notScored: true })
  })

  it("X6: no result for a Student before release", () => {
    expect(resultFor({ staff: false }, { releasedAt: null }, content, attempt, scores)).toBeNull()
  })

  it("after release: the total is out of E1, E2 shows the sample marked not scored — never the rubric", () => {
    const result = resultFor({ staff: false }, { releasedAt: "2026-12-03T00:00:00.000Z" }, content, attempt, scores)
    expect(result).toMatchObject({ earned: 1, max: 1, pending: 0 })
    const q = e2(result)
    expect(q).toMatchObject({ earned: 0, key: { type: "short", notScored: true, sample: expect.stringContaining("undefined behavior") } })
    expect(q.key.type === "short" && q.key.rubric).toEqual([])
    expect(JSON.stringify(result)).not.toContain("บอกว่าอ่านค่าที่ไม่ได้กำหนด")
  })
})
