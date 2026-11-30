import { describe, it, expect } from "vitest"
import { parseGradedQuizImport, type GradedQuestion } from "./import"
import { MAX_TEXT_ANSWER, isAnswered, parseAnswer } from "./answers"
import w03 from "./fixtures/w03-quiz.json"

const parsed = parseGradedQuizImport(w03, { language: "cpp" })
if (!parsed.ok) throw new Error("fixture")
const q = (id: string) => parsed.quiz.sections.flatMap((s) => s.questions).find((x) => x.id === id) as GradedQuestion

describe("parseAnswer — one question's answer as a Student saves it (#136)", () => {
  it.each([
    ["B1a", "B", "B"],
    ["A1", "+a\n+b\n", "+a\n+b\n"],
    ["C3", "ASan ไม่ติดตามค่า", "ASan ไม่ติดตามค่า"],
    ["B1b", { w: "-Wreorder", fix: "n * 10" }, { w: "-Wreorder", fix: "n * 10" }],
    ["B1b", { fix: "10*n" }, { fix: "10*n" }],
    ["B1a", null, null],
  ])("%s accepts %j", (id, value, answer) => {
    expect(parseAnswer(q(id), value)).toEqual({ ok: true, answer })
  })

  it.each([
    ["B1a", "E", "an mcq answer that names no choice"],
    ["B1a", 1, "an mcq answer that isn't a string"],
    ["A1", 5, "a trace answer that isn't text"],
    ["A1", "x".repeat(MAX_TEXT_ANSWER + 1), "a trace answer longer than the limit"],
    ["C3", "x".repeat(601), "a short answer over maxChars"],
    ["B1b", "n*10", "a fill answer that isn't an object"],
    ["B1b", { nope: "x" }, "a fill answer naming an unknown blank"],
    ["B1b", { w: "-Wall" }, "a select blank answered with no option"],
    ["B1b", { fix: 10 }, "a text blank answered with no text"],
  ] as [string, unknown, string][])("%s refuses %j (%s)", (id, value) => {
    expect(parseAnswer(q(id), value).ok).toBe(false)
  })
})

describe("isAnswered", () => {
  it.each([
    [undefined, false],
    [null, false],
    ["", false],
    ["   ", false],
    ["B", true],
    [{}, false],
    [{ w: "" }, false],
    [{ w: "-Wreorder" }, true],
  ])("%j → %s", (answer, expected) => {
    expect(isAnswered(answer)).toBe(expected)
  })
})
