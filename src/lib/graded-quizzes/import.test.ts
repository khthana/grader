import { describe, it, expect } from "vitest"
import { parseGradedQuizImport, type GradedQuizImportResult } from "./import"
import w03 from "./fixtures/w03-quiz.json"
import exitTicket from "./fixtures/exit-ticket.json"

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T

function ok(result: GradedQuizImportResult) {
  if (!result.ok) throw new Error(`expected ok, got ${JSON.stringify(result.errors)}`)
  return result.quiz
}
function errorsOf(result: GradedQuizImportResult) {
  if (result.ok) throw new Error("expected errors, got ok")
  return result.errors
}

// A small valid format 2 quiz without sections, one question of each kind.
function flat(): Record<string, unknown> {
  return {
    format: 2,
    kind: "quiz",
    key: "T-01",
    title: "Quiz ทดลอง",
    timeLimitMin: 15,
    language: { id: "cpp", flags: "-std=c++17" },
    questions: [
      {
        id: "Q1",
        type: "mcq",
        points: 1,
        prompt: "ข้อไหนถูก",
        choices: [
          { letter: "A", text: "ถูก", correct: true },
          { letter: "B", text: "ผิด", correct: false },
        ],
      },
      { id: "Q2", type: "trace", points: 2, prompt: "ผลลัพธ์", code: "int main(){}", expected: "x\n" },
      {
        id: "Q3",
        type: "fill",
        points: 1,
        prompt: "เติม",
        template: "a [[x]] b [[y]]",
        blanks: [
          { id: "x", kind: "select", options: ["p", "q"], answer: "p", points: 0.5 },
          { id: "y", kind: "text", answer: ["1", "one"], points: 0.5 },
        ],
      },
      {
        id: "Q4",
        type: "short",
        points: 1,
        prompt: "อธิบาย",
        rubric: [
          { id: "r1", text: "ข้อหนึ่ง", points: 0.5 },
          { id: "r2", text: "ข้อสอง", points: 0.5 },
        ],
      },
    ],
  }
}
const q = (data: Record<string, unknown>, i: number) => (data.questions as Record<string, unknown>[])[i]

describe("parseGradedQuizImport — accepts", () => {
  it("the Week 3 example from the spec (Appendix A), with its sections and variants", () => {
    const quiz = ok(parseGradedQuizImport(w03, { language: "cpp" }))
    expect(quiz.key).toBe("OOP-W03-quiz")
    expect(quiz.timeLimitMin).toBe(20)
    expect(quiz.language).toEqual({ id: "cpp", flags: "-std=c++17 -Wall -Wextra -Wpedantic -g" })
    expect(quiz.shuffle).toEqual({ sections: false, questions: false, choices: true })
    expect(quiz.sections.map((s) => s.id)).toEqual(["A", "B", "C"])
    expect(quiz.sections.flatMap((s) => s.questions.map((x) => `${x.id}:${x.type}`))).toEqual([
      "A1:trace",
      "B1a:mcq",
      "B1b:fill",
      "B2:mcq",
      "C3:short",
    ])
    expect(quiz.maxScore).toBe(6)
    expect(quiz.needsVerify).toBe(true)

    const a1 = quiz.sections[0].questions[0]
    if (a1.type !== "trace") throw new Error("A1 is a trace")
    expect(a1.variants.map((v) => v.id)).toEqual(["v1", "v2"])
    expect(a1.variants[1].expected).toBe("+a\n+b\n+c\n-c\n-b\ncaught d\nend\n-a\n")
    expect(a1.scoring).toEqual({ mode: "lcs", floor: 0.5, round: 0.5 })

    const b1b = quiz.sections[1].questions[1]
    if (b1b.type !== "fill") throw new Error("B1b is a fill")
    expect(b1b.blanks[1]).toEqual({
      id: "fix",
      kind: "text",
      options: [],
      answers: ["n*10", "10*n"],
      ignoreSpaces: true,
      points: 0.5,
    })

    const b2 = quiz.sections[1].questions[2]
    if (b2.type !== "mcq") throw new Error("B2 is an mcq")
    expect(b2.verify).toEqual({ compile: "error", errorContains: "read-only member" })
    expect(b2.choices.map((c) => c.id)).toEqual(["A", "B", "C", "D"])
  })

  it("questions without sections → one untitled section; code + expected → a single variant", () => {
    const quiz = ok(parseGradedQuizImport(flat(), { language: "cpp" }))
    expect(quiz.sections).toHaveLength(1)
    expect(quiz.sections[0]).toMatchObject({ id: "", title: "" })
    expect(quiz.maxScore).toBe(5)
    const trace = quiz.sections[0].questions[1]
    if (trace.type !== "trace") throw new Error("Q2 is a trace")
    expect(trace.variants).toEqual([{ id: "v1", code: "int main(){}", stdin: "", expected: "x\n" }])
  })

  it("a quiz with no program to check needs no verify, in any course language", () => {
    const data = flat()
    data.questions = [q(data, 0), q(data, 2), q(data, 3)]
    delete data.language
    const quiz = ok(parseGradedQuizImport(data, { language: "python" }))
    expect(quiz.needsVerify).toBe(false)
    expect(quiz.language).toBeNull()
  })

  it("an Exit Ticket (kind exit) keeps its kind; a Quiz is kind quiz (#194)", () => {
    expect(ok(parseGradedQuizImport(exitTicket, { language: "cpp" })).kind).toBe("exit")
    expect(ok(parseGradedQuizImport(flat(), { language: "cpp" })).kind).toBe("quiz")
  })

  it("shuffle.sections on is accepted with a notice — sections always keep file order (#138)", () => {
    const res = parseGradedQuizImport({ ...flat(), shuffle: { sections: true, questions: false, choices: true } }, {
      language: "cpp",
    })
    expect(res.ok && res.notices).toEqual([expect.stringContaining("shuffle.sections")])
  })
})

describe("parseGradedQuizImport — rejects, with a path per problem", () => {
  const cases: { name: string; change: (d: Record<string, unknown>) => void; language?: string; path: string; message?: RegExp }[] = [
    { name: "not format 2", change: (d) => delete d.format, path: "format" },
    {
      name: "a Pre-test (points to the Pre/Post-test page)",
      change: (d) => (d.kind = "pretest"),
      path: "kind",
      message: /"Pre\/Post-test"/,
    },
    { name: "a Post-test", change: (d) => (d.kind = "posttest"), path: "kind", message: /"Pre\/Post-test"/ },
    { name: "an unknown kind", change: (d) => (d.kind = "survey"), path: "kind", message: /"check" \(Milestone Check\)/ },
    { name: "a Don't Know choice", change: (d) => (d.dontKnow = "ไม่ทราบ"), path: "dontKnow" },
    { name: "no time limit", change: (d) => delete d.timeLimitMin, path: "timeLimitMin" },
    { name: "no key", change: (d) => delete d.key, path: "key" },
    {
      name: "a language other than the course's",
      change: (d) => (d.language = { id: "c", flags: "" }),
      path: "language.id",
    },
    {
      name: "a trace question in a Python course",
      change: (d) => {
        d.questions = [q(d, 1)]
        delete d.language
      },
      language: "python",
      path: "questions[0]",
      message: /C\+\+/,
    },
    {
      name: "a verify in a C course",
      change: (d) => {
        d.questions = [{ ...q(d, 0), code: "int main(){}", verify: { compile: "ok" } }]
        d.language = { id: "c", flags: "" }
      },
      language: "c",
      path: "questions[0].verify",
      message: /C\+\+/,
    },
    {
      name: "an mcq with two correct choices",
      change: (d) => ((q(d, 0).choices as Record<string, unknown>[])[1].correct = true),
      path: "questions[0].choices",
    },
    {
      name: "an mcq with no correct choice",
      change: (d) => ((q(d, 0).choices as Record<string, unknown>[])[0].correct = false),
      path: "questions[0].choices",
    },
    { name: "a duplicate question id", change: (d) => (q(d, 1).id = "Q1"), path: "questions[1].id" },
    {
      name: "a blank missing from the template",
      change: (d) => (q(d, 2).template = "a [[x]] b"),
      path: "questions[2].blanks",
    },
    {
      name: "a template placeholder with no blank",
      change: (d) => (q(d, 2).template = "a [[x]] b [[y]] c [[z]]"),
      path: "questions[2].blanks",
    },
    {
      name: "blank points that don't add up to the question's points",
      change: (d) => (q(d, 2).points = 2),
      path: "questions[2].blanks",
    },
    {
      name: "rubric points that don't add up to the question's points",
      change: (d) => ((q(d, 3).rubric as Record<string, unknown>[])[1].points = 1),
      path: "questions[3].rubric",
    },
    { name: "an unknown question type", change: (d) => (q(d, 0).type = "essay"), path: "questions[0].type" },
    {
      name: "a trace with neither variants nor code + expected",
      change: (d) => delete q(d, 1).expected,
      path: "questions[1]",
    },
    {
      name: "a select blank whose answer isn't one of its options",
      change: (d) => ((q(d, 2).blanks as Record<string, unknown>[])[0].answer = "r"),
      path: "questions[2].blanks[0].answer",
    },
    {
      name: "a trace floor outside [0, 1)",
      change: (d) => (q(d, 1).scoring = { mode: "lcs", floor: 1 }),
      path: "questions[1].scoring.floor",
    },
    {
      name: "both sections and questions",
      change: (d) => (d.sections = [{ id: "A", title: "A", questions: [] }]),
      path: "sections",
    },
  ]

  it.each(cases)("$name", ({ change, language, path, message }) => {
    const data = clone(flat())
    change(data)
    const errors = errorsOf(parseGradedQuizImport(data, { language: language ?? "cpp" }))
    const hit = errors.find((e) => e.path === path)
    expect(hit, JSON.stringify(errors)).toBeDefined()
    if (message) expect(hit!.message).toMatch(message)
  })

  it("reports every problem at once, under the section path", () => {
    const data = clone(w03) as unknown as { sections: { questions: Record<string, unknown>[] }[] }
    data.sections[1].questions[0].id = "A1"
    data.sections[2].questions[0].points = 3
    const errors = errorsOf(parseGradedQuizImport(data, { language: "cpp" }))
    expect(errors.map((e) => e.path)).toEqual(["sections[1].questions[0].id", "sections[2].questions[0].rubric"])
  })

  it("rejects something that isn't an object", () => {
    expect(errorsOf(parseGradedQuizImport([], { language: "cpp" }))).toEqual([
      { path: "", message: "ไฟล์ต้องเป็น JSON object" },
    ])
  })
})
