import { describe, it, expect } from "vitest"
import { validateProblemInput } from "./validation"
import { NO_TEST_ITEM_ERROR } from "@/lib/grading/unit-check"

const validInput = {
  title: "Hello World",
  weekId: 1,
  dueAt: null,
  closeAt: null,
  testCases: [{}],
}

describe("validateProblemInput", () => {
  it("valid input returns { valid: true }", () => {
    const result = validateProblemInput(validInput)
    expect(result.valid).toBe(true)
    expect(result.errors).toEqual({})
  })

  it("missing title → error", () => {
    const result = validateProblemInput({ ...validInput, title: "" })
    expect(result.valid).toBe(false)
    expect(result.errors.title).toBeTruthy()
  })

  it("missing weekId → error", () => {
    const result = validateProblemInput({ ...validInput, weekId: undefined })
    expect(result.valid).toBe(false)
    expect(result.errors.weekId).toBeTruthy()
  })

  it("zero test cases → error", () => {
    const result = validateProblemInput({ ...validInput, testCases: [] })
    expect(result.valid).toBe(false)
    expect(result.errors.testCases).toBeTruthy()
  })

  it("score < 0 → error", () => {
    const result = validateProblemInput({ ...validInput, score: -1 })
    expect(result.valid).toBe(false)
    expect(result.errors.score).toBeTruthy()
  })

  it("score = 0 → valid", () => {
    const result = validateProblemInput({ ...validInput, score: 0 })
    expect(result.valid).toBe(true)
  })

  it("close_at < due_at → error", () => {
    const result = validateProblemInput({
      ...validInput,
      dueAt: "2026-06-20T00:00:00Z",
      closeAt: "2026-06-19T00:00:00Z",
    })
    expect(result.valid).toBe(false)
    expect(result.errors.closeAt).toBeTruthy()
  })

  it("close_at = due_at → valid", () => {
    const result = validateProblemInput({
      ...validInput,
      dueAt: "2026-06-20T00:00:00Z",
      closeAt: "2026-06-20T00:00:00Z",
    })
    expect(result.valid).toBe(true)
  })

  it("only due_at set (no close_at) → valid", () => {
    const result = validateProblemInput({
      ...validInput,
      dueAt: "2026-06-20T00:00:00Z",
      closeAt: null,
    })
    expect(result.valid).toBe(true)
  })

  it("unit problem with empty unitTestCode → error", () => {
    const result = validateProblemInput({ ...validInput, problemType: "unit", unitTestCode: "" })
    expect(result.valid).toBe(false)
    expect(result.errors.unitTestCode).toBeTruthy()
  })

  it.each([
    ["setup only", "x = 1\nprint(x)"],
    ["a comment mentioning assert", "# assert add(1, 2) == 3\nx = 1"],
    ["a helper def that isn't a test", "def helper():\n    return 1"],
    ["an assert only inside a helper def", "def check(x):\n    assert add(x, 0) == x"],
    ["a unittest-style class", "class TestAdd:\n    def test_zero(self):\n        assert add(0, 0) == 0"],
    ["an async def test_", "async def test_add():\n    assert add(1, 1) == 2"],
    ["a decorated helper", "@cache\ndef helper(x):\n    assert x"],
  ])("unit problem whose Unit Test Code has no Test Item (%s) → error (#171)", (_name, unitTestCode) => {
    const result = validateProblemInput({ ...validInput, problemType: "unit", unitTestCode })
    expect(result.errors.unitTestCode).toBe(NO_TEST_ITEM_ERROR)
  })

  it.each([
    ["a top-level assert", "assert add(1, 2) == 3"],
    ["an assert inside a loop", "for a in [1, 2]:\n    assert add(a, 0) == a"],
    ["a def test_ function", "def test_add():\n    pass"],
    ["an assert after a helper def", "def double(x):\n    return x * 2\n\nassert add(double(1), 0) == 2"],
    ["an assert with a trailing comment", "assert add(1, 1) == 2  # basic"],
  ])("unit problem with a Test Item (%s) → valid (#171)", (_name, unitTestCode) => {
    expect(validateProblemInput({ ...validInput, problemType: "unit", unitTestCode, testCases: [] }).valid).toBe(true)
  })

  it("unit problem with unitTestCode → valid (no test cases required)", () => {
    const result = validateProblemInput({
      title: "Add", weekId: 1, dueAt: null, closeAt: null,
      problemType: "unit", unitTestCode: "assert add(1, 2) == 3", testCases: [],
    })
    expect(result.valid).toBe(true)
  })

  it("unit problem with empty functionName → valid (function name now optional)", () => {
    const result = validateProblemInput({
      ...validInput, problemType: "unit", functionName: "", unitTestCode: "assert add(1,2)==3",
    })
    expect(result.valid).toBe(true)
  })

  it("problemType omitted → valid (backward compat)", () => {
    const result = validateProblemInput(validInput)
    expect(result.valid).toBe(true)
  })

  it("blacklist with empty-string term → error", () => {
    const result = validateProblemInput({ ...validInput, blacklist: ["sort", ""] })
    expect(result.valid).toBe(false)
    expect(result.errors.blacklist).toBeTruthy()
  })

  it("whitelist undefined → valid", () => {
    const result = validateProblemInput({ ...validInput, whitelist: undefined })
    expect(result.valid).toBe(true)
  })

  it("unit mode in a non-Python course → error (unit harness is Python-only)", () => {
    const result = validateProblemInput({
      ...validInput,
      problemType: "unit",
      unitTestCode: "assert add(1,2)==3",
      language: "c",
    })
    expect(result.valid).toBe(false)
    expect(result.errors.problemType).toBeTruthy()
  })

  it("io mode in a non-Python course → valid", () => {
    const result = validateProblemInput({ ...validInput, problemType: "io", language: "c" })
    expect(result.valid).toBe(true)
  })

  it("unit mode with no language given → valid (defaults to Python)", () => {
    const result = validateProblemInput({
      ...validInput,
      problemType: "unit",
      unitTestCode: "assert add(1,2)==3",
    })
    expect(result.valid).toBe(true)
  })
})

describe("validateProblemInput — test-case scores (#66)", () => {
  const base = { title: "T", weekId: 1 }
  const tc = (score: unknown) => ({ input: "", expectedOutput: "", isHidden: false, score, sortOrder: 0 })

  it("accepts zero and positive integer scores, and an unset score", () => {
    expect(validateProblemInput({ ...base, testCases: [tc(0), tc(15), tc(undefined)] }).valid).toBe(true)
  })

  it("rejects negative, fractional, or non-numeric scores", () => {
    for (const bad of [-1, 2.5, "10"]) {
      const r = validateProblemInput({ ...base, testCases: [tc(bad)] })
      expect(r.valid).toBe(false)
      expect(r.errors.testCases).toBeTruthy()
    }
  })
})
