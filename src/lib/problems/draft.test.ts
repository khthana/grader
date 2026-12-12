// #83 — the Problem Draft module: one place turns an untrusted authoring body
// (+ the stored Problem on edit) into the exact Problem that gets validated and
// written, so validation and persistence can't disagree.
import { describe, it, expect } from "vitest"
import { buildProblemDraft } from "./draft"
import type { ProblemDetail } from "./repository"

const IO_CASES = [
  { input: "1", expectedOutput: "1", isHidden: false, score: 15, sortOrder: 0 },
  { input: "2", expectedOutput: "2", isHidden: true, sortOrder: 1 },
]

function stored(over: Partial<ProblemDetail> = {}): ProblemDetail {
  return {
    id: 7,
    courseCode: "C01",
    courseYear: 2567,
    courseSemester: 1,
    weekId: 3,
    problemNo: 1,
    title: "Stored",
    description: "desc",
    inputSpec: "in",
    outputSpec: "out",
    score: 25,
    dueAt: "2026-10-01T00:00:00.000Z",
    closeAt: "2026-10-02T00:00:00.000Z",
    language: "python",
    problemType: "io",
    functionName: "",
    starterCode: "",
    unitTestCode: "",
    blacklist: [],
    whitelist: [],
    createdAt: "2026-09-01T00:00:00.000Z",
    testCases: [
      { id: 1, problemId: 7, input: "a", expectedOutput: "A", isHidden: false, score: 10, sortOrder: 0 },
    ],
    ...over,
  }
}

const storedUnit = () =>
  stored({ problemType: "unit", unitTestCode: "assert add(1, 2) == 3", testCases: [] })

describe("buildProblemDraft — create (#83)", () => {
  it("defaults to io, trims text, derives the max score, and takes the course language", () => {
    const r = buildProblemDraft(
      { title: "  Sum ", weekId: 3, description: " d ", language: "c", testCases: IO_CASES },
      { language: "python" }
    )
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.draft.problemType).toBe("io")
    expect(r.draft.title).toBe("Sum")
    expect(r.draft.description).toBe("d")
    expect(r.draft.language).toBe("python")
    expect(r.draft.score).toBe(16) // 15 + default 1
    expect(r.draft.testCases).toEqual(IO_CASES)
  })

  it("returns the validation errors", () => {
    const r = buildProblemDraft({ title: " ", testCases: [] }, { language: "python" })
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(Object.keys(r.errors).sort()).toEqual(["testCases", "title", "weekId"])
  })

  it("unit mode keeps problem.score as the max and stores no Test Cases", () => {
    const r = buildProblemDraft(
      { title: "U", weekId: 3, problemType: "unit", score: 40, unitTestCode: "assert f()", testCases: IO_CASES },
      { language: "python" }
    )
    expect(r.ok && r.draft).toMatchObject({ problemType: "unit", score: 40, testCases: [] })
  })

  it("a wrong-typed field is a validation error, not a crash", () => {
    const r = buildProblemDraft(
      { title: 5, weekId: "3", blacklist: "x", dueAt: 1, testCases: [null] },
      { language: "python" }
    )
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(Object.keys(r.errors).sort()).toEqual(["blacklist", "dueAt", "testCases", "title", "weekId"])
  })

  it("rejects unit mode in a non-Python course", () => {
    const r = buildProblemDraft(
      { title: "U", weekId: 3, problemType: "unit", unitTestCode: "assert f()" },
      { language: "c" }
    )
    expect(!r.ok && r.errors.problemType).toBeTruthy()
  })
})

describe("buildProblemDraft — edit merges over the stored Problem (#83)", () => {
  it("omitting problemType on a unit Problem is validated AND written as unit", () => {
    // The bug: validation read the body (absent = io → needs Test Cases) while
    // the write kept the stored unit type.
    const r = buildProblemDraft({ title: "Edited" }, { language: "python", existing: storedUnit() })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.draft.problemType).toBe("unit")
    expect(r.draft.unitTestCode).toBe("assert add(1, 2) == 3")
    expect(r.draft.testCases).toEqual([])
  })

  it("a unit Problem never gets Test Cases attached, even when the body sends some", () => {
    const r = buildProblemDraft({ testCases: IO_CASES }, { language: "python", existing: storedUnit() })
    expect(r.ok && r.draft.testCases).toEqual([])
  })

  it("omitted testCases keep the stored ones (and the max score follows them)", () => {
    const r = buildProblemDraft({ title: "Edited" }, { language: "python", existing: stored() })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.draft.testCases).toEqual([
      { input: "a", expectedOutput: "A", isHidden: false, score: 10, sortOrder: 0 },
    ])
    expect(r.draft.score).toBe(10)
  })

  it("omitted fields keep their stored value; an explicit null clears a deadline", () => {
    const r = buildProblemDraft({ closeAt: null }, { language: "python", existing: stored() })
    expect(r.ok && r.draft).toMatchObject({
      title: "Stored",
      description: "desc",
      weekId: 3,
      dueAt: "2026-10-01T00:00:00.000Z",
      closeAt: null,
    })
  })

  it("null on a non-deadline field keeps the stored value", () => {
    const r = buildProblemDraft(
      { title: null, problemType: null, blacklist: null, testCases: null },
      { language: "python", existing: stored({ blacklist: ["eval"] }) }
    )
    expect(r.ok && r.draft).toMatchObject({
      title: "Stored",
      problemType: "io",
      blacklist: ["eval"],
      testCases: [{ input: "a" }],
    })
  })

  it("a Problem keeps its Week on edit", () => {
    const r = buildProblemDraft({ weekId: 9 }, { language: "python", existing: stored() })
    expect(r.ok && r.draft.weekId).toBe(3)
  })

  it("an explicit type switch is validated as the new type", () => {
    const toUnit = buildProblemDraft({ problemType: "unit" }, { language: "python", existing: stored() })
    expect(!toUnit.ok && toUnit.errors.unitTestCode).toBeTruthy()
    const toIo = buildProblemDraft({ problemType: "io" }, { language: "python", existing: storedUnit() })
    expect(!toIo.ok && toIo.errors.testCases).toBeTruthy()
  })

  it("leaves the reference solution untouched unless the body sends one", () => {
    const keep = buildProblemDraft({}, { language: "python", existing: stored() })
    expect(keep.ok && keep.draft.referenceSolution).toBeUndefined()
    const set = buildProblemDraft({ referenceSolution: "print(1)" }, { language: "python", existing: stored() })
    expect(set.ok && set.draft.referenceSolution).toBe("print(1)")
  })

  it("re-syncs the language to the course's", () => {
    const r = buildProblemDraft({ language: "c" }, { language: "python", existing: stored({ language: "c" }) })
    expect(r.ok && r.draft.language).toBe("python")
  })
})

describe("buildProblemDraft — Split Test Set (#225)", () => {
  const split = (g17: number, g18: number) => [
    { input: "1", expectedOutput: "1", isHidden: false, score: g17, sortOrder: 0, groupKey: "17" },
    { input: "2", expectedOutput: "2", isHidden: false, score: g18, sortOrder: 1, groupKey: "18" },
  ]

  it("keeps each case's Group and derives the max score from one Group", () => {
    const result = buildProblemDraft({ testCases: split(2, 2) }, { language: "python", existing: stored() })
    if (!result.ok) throw new Error(JSON.stringify(result.errors))
    expect(result.draft.testCases.map((tc) => tc.groupKey)).toEqual(["17", "18"])
    expect(result.draft.score).toBe(2)
  })

  it("keeps the stored Groups when the body leaves the cases out", () => {
    const existing = stored({
      testCases: split(1, 1).map((tc, i) => ({ ...tc, id: i + 1, problemId: 7 })),
    })
    const result = buildProblemDraft({ title: "New" }, { language: "python", existing })
    if (!result.ok) throw new Error(JSON.stringify(result.errors))
    expect(result.draft.testCases.map((tc) => tc.groupKey)).toEqual(["17", "18"])
  })

  it("refuses Groups whose totals differ", () => {
    const result = buildProblemDraft({ testCases: split(2, 1) }, { language: "python", existing: stored() })
    expect(result).toEqual({
      ok: false,
      errors: { testCases: "คะแนนรวมของแต่ละกลุ่มต้องเท่ากัน (กลุ่ม 17 = 2, กลุ่ม 18 = 1)" },
    })
  })

  it("refuses a Shared case among Group cases", () => {
    const cases = [...split(1, 1), { input: "3", expectedOutput: "3", isHidden: false, score: 1, sortOrder: 2 }]
    const result = buildProblemDraft({ testCases: cases }, { language: "python", existing: stored() })
    expect(result.ok).toBe(false)
  })

  it("refuses a Group that isn't text", () => {
    const cases = [{ input: "1", expectedOutput: "1", isHidden: false, sortOrder: 0, groupKey: 17 }]
    const result = buildProblemDraft({ testCases: cases }, { language: "python", existing: stored() })
    expect(result.ok).toBe(false)
  })
})
