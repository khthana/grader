import { describe, it, expect } from "vitest"
import { findAutoQuestion, parseScoreOverride } from "./override"
import { effectivePoints } from "./scoring"
import { parseGradedQuizImport } from "./import"
import w03 from "./fixtures/w03-quiz.json"

const parsed = parseGradedQuizImport(w03, { language: "cpp" })
if (!parsed.ok) throw new Error("fixture")
const content = parsed.quiz
const B2 = findAutoQuestion(content, "B2")! // mcq, 1 point

describe("findAutoQuestion", () => {
  it("finds an automatically scored question, never a short one or an unknown id", () => {
    expect(findAutoQuestion(content, "A1")?.type).toBe("trace")
    expect(findAutoQuestion(content, "B1b")?.type).toBe("fill")
    expect(findAutoQuestion(content, "C3")).toBeNull()
    expect(findAutoQuestion(content, "Z9")).toBeNull()
  })
})

describe("parseScoreOverride (#144)", () => {
  it("takes points 0 … the question's points (2 decimals) with a reason", () => {
    expect(parseScoreOverride(B2, { points: 1, reason: " คำตอบถูกแต่เครื่องไม่รับ " })).toEqual({
      ok: true,
      override: { points: 1, reason: "คำตอบถูกแต่เครื่องไม่รับ" },
    })
    expect(parseScoreOverride(B2, { points: 0.25, reason: "x" })).toMatchObject({ ok: true })
  })

  it.each([
    [{ points: 1 }, "reason"],
    [{ points: 1, reason: "  " }, "reason"],
    [{ points: 1, reason: "x".repeat(501) }, "reason"],
    [{ points: 2, reason: "x" }, "points"],
    [{ points: -1, reason: "x" }, "points"],
    [{ points: 0.333, reason: "x" }, "points"],
    [{ points: "1", reason: "x" }, "points"],
    [{ reason: "x" }, "points"],
  ])("refuses %j (%s)", (body, field) => {
    const r = parseScoreOverride(B2, body)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(Object.keys(r.errors)).toContain(field)
  })

  it("points: null clears it — no reason needed", () => {
    expect(parseScoreOverride(B2, { points: null })).toEqual({ ok: true, override: null })
  })

  it("refuses a body that isn't an object", () => {
    expect(parseScoreOverride(B2, null).ok).toBe(false)
  })
})

describe("effectivePoints — staff's override, else the review, else automatic", () => {
  it.each([
    [1, null, null, 1],
    [null, null, null, null],
    [0, { points: 0.5 }, null, 0.5],
    [0, null, { points: 1 }, 1],
    [0, { points: 0.5 }, { points: 0 }, 0],
  ])("auto %s, review %j, override %j → %s", (auto, review, override, expected) => {
    expect(effectivePoints(auto, review, override)).toBe(expected)
  })
})
