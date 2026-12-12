import { describe, it, expect } from "vitest"
import { gradeResultFor, problemFor, sampleTestCases } from "./student-view"
import type { GradeResult, TestResult } from "@/types"

// #84 — one suite for every "staff sees raw / student sees redacted" decision:
// staff/student × io/unit × hidden/visible, for both a Problem and a GradeResult.

const STAFF = { staff: true }
const STUDENT = { staff: false }

const visibleCase = { id: 1, input: "1", expectedOutput: "a", isHidden: false }
const hiddenCase = { id: 2, input: "2", expectedOutput: "b", isHidden: true }

function problem(problemType: "io" | "unit") {
  return {
    id: 7,
    title: "T",
    problemType,
    unitTestCode: problemType === "unit" ? "assert add(1, 2) == 3" : "",
    testCases: problemType === "io" ? [visibleCase, hiddenCase] : [],
  }
}

function res(testCaseId: number, over: Partial<TestResult> = {}): TestResult {
  return {
    testCaseId,
    passed: false,
    actualOutput: "leak",
    expectedOutput: "ans",
    executionTime: 4,
    error: "boom",
    ...over,
  }
}

function graded(results: TestResult[]): GradeResult {
  return { pointsEarned: 10, pointsMax: 20, totalTests: results.length, passedTests: 1, results, feedback: "f" }
}

// A unit Test Item for a Student: pass/fail, no output, no "hidden" badge.
const passFail = (r: TestResult) => ({
  testCaseId: r.testCaseId,
  passed: r.passed,
  executionTime: r.executionTime,
  expectedOutput: "",
  actualOutput: "",
})

// A withheld result keeps pass/fail only.
const withheld = (r: TestResult) => ({
  testCaseId: r.testCaseId,
  passed: r.passed,
  executionTime: r.executionTime,
  expectedOutput: "",
  actualOutput: "",
  hidden: true,
})

describe("problemFor", () => {
  it.each([
    ["staff", "io", STAFF, [visibleCase, hiddenCase], true],
    ["staff", "unit", STAFF, [], true],
    ["student", "io", STUDENT, [visibleCase], false],
    ["student", "unit", STUDENT, [], false],
  ] as const)("%s × %s", (_who, type, viewer, cases, seesUnitCode) => {
    const p = problem(type)
    const view = problemFor(viewer, p)
    expect(view.testCases).toEqual(cases)
    expect("unitTestCode" in view).toBe(seesUnitCode)
    expect(view).toMatchObject({ id: 7, title: "T", problemType: type })
  })

  it("staff get the Problem untouched", () => {
    const p = problem("io")
    expect(problemFor(STAFF, p)).toBe(p)
  })
})

describe("sampleTestCases", () => {
  it("the cases shown on the problem page are the visible ones, for every viewer", () => {
    expect(sampleTestCases(problem("io"))).toEqual([visibleCase])
  })
})

describe("gradeResultFor", () => {
  const visible = res(1)
  const hidden = res(2)
  const unit = res(0, { actualOutput: "assert add(1, 2) == 3", error: "Traceback ... assert add(1, 2) == 3" })

  it.each([
    ["staff", "io", "visible", STAFF, visible, visible],
    ["staff", "io", "hidden", STAFF, hidden, hidden],
    ["staff", "unit", "block", STAFF, unit, unit],
    ["student", "io", "visible", STUDENT, visible, visible],
    ["student", "io", "hidden (#71)", STUDENT, hidden, withheld(hidden)],
    // A unit result without a Unit Check failure (e.g. one stored before #169)
    // shows pass/fail only — never what the program printed (#79).
    ["student", "unit", "block (#79)", STUDENT, unit, passFail(unit)],
  ] as const)("%s × %s × %s", (_who, type, _case, viewer, input, expected) => {
    const out = gradeResultFor(viewer, graded([input]), problem(type))
    expect(out.results).toEqual([expected])
    expect(out).toMatchObject({ pointsEarned: 10, pointsMax: 20, passedTests: 1, feedback: "f" })
  })

  it("student × io × compile failure: keeps the gcc error (their own code), blanks any output", () => {
    const compile = res(0, { error: "main.c:1: error: expected ';'", errored: true })
    const out = gradeResultFor(STUDENT, graded([compile]), problem("io"))
    expect(out.results).toEqual([
      { ...compile, expectedOutput: "", actualOutput: "" },
    ])
  })

  it("student × io × an id that is no visible case is withheld (fails closed)", () => {
    const stray = res(99)
    expect(gradeResultFor(STUDENT, graded([stray]), problem("io")).results).toEqual([withheld(stray)])
  })

  it("staff get the GradeResult untouched", () => {
    const g = graded([hidden])
    expect(gradeResultFor(STAFF, g, problem("io"))).toBe(g)
  })
})

// #169 — a Student sees the Unit Check report: which Test Items passed, and for
// the failing one its number, assert message, reason and the line in their own
// code. Never the staff log (stdout + traceback) or any Unit Test Code line.
describe("gradeResultFor — Unit Check (#169)", () => {
  const passed = (k: number) => res(k, { passed: true, actualOutput: "", expectedOutput: "", error: undefined })
  const LOG = '--- stdout ---\n1 2\n--- traceback ---\n  File "<tests>", line 2\n    assert add(1, 2) == 3'
  const failing = (unitFailure: TestResult["unitFailure"]) =>
    res(unitFailure!.item, { actualOutput: "", expectedOutput: "", error: LOG, errored: true, unitFailure })

  it.each([
    ["assertion with a message", { item: 3, kind: "assertion", message: "กรณีลิสต์ว่าง" }],
    ["error with its line", { item: 3, kind: "error", errorType: "TypeError", errorMessage: "bad", line: 4 }],
    ["setup error", { item: 3, kind: "setup", errorType: "ZeroDivisionError", errorMessage: "division by zero" }],
    ["load error", { item: 0, kind: "load", errorType: "SyntaxError", errorMessage: "invalid syntax", line: 7 }],
    ["premature end", { item: 3, kind: "ended" }],
    ["timeout", { item: 3, kind: "timeout" }],
  ] as const)("student × %s: the report, never the log", (_name, failure) => {
    const fail = failing({ ...failure })
    const out = gradeResultFor(STUDENT, graded([passed(1), passed(2), fail]), problem("unit"))
    expect(out.results).toEqual([passFail(passed(1)), passFail(passed(2)), { ...passFail(fail), unitFailure: failure }])
    expect(JSON.stringify(out)).not.toContain("assert add")
    expect(JSON.stringify(out)).not.toContain("<tests>")
  })

  it("staff see the log", () => {
    const g = graded([passed(1), failing({ item: 2, kind: "assertion" })])
    expect(gradeResultFor(STAFF, g, problem("unit"))).toBe(g)
  })

  it("broken tests / runner: the reason only, never their detail", () => {
    const fail = failing({ item: 0, kind: "tests", errorType: "SyntaxError", errorMessage: "assert add(1, 2) ==" })
    expect(gradeResultFor(STUDENT, graded([fail]), problem("unit")).results[0].unitFailure).toEqual({
      item: 0,
      kind: "tests",
    })
  })

  it("fails closed: an unknown field on a failure is dropped; a message only rides an assertion", () => {
    const fail = failing({ item: 1, kind: "error", message: "x", trace: "secret" } as never)
    expect(gradeResultFor(STUDENT, graded([fail]), problem("unit")).results[0].unitFailure).toEqual({
      item: 1,
      kind: "error",
    })
  })

  it("a passing Test Item never carries the log", () => {
    const last = res(1, { passed: true, error: LOG })
    expect(gradeResultFor(STUDENT, graded([last]), problem("unit")).results).toEqual([passFail(last)])
  })
})

describe("Split Test Set (#225)", () => {
  const split = {
    id: 7,
    title: "T",
    problemType: "io" as const,
    unitTestCode: "",
    testCases: [
      { id: 1, input: "a", expectedOutput: "A", isHidden: false, groupKey: "17" },
      { id: 2, input: "b", expectedOutput: "B", isHidden: false, groupKey: "18" },
      { id: 3, input: "c", expectedOutput: "C", isHidden: true, groupKey: "18" },
    ],
  }

  it("shows a Student only their own Group's visible cases", () => {
    expect(problemFor({ staff: false, group: "18" }, split).testCases.map((tc) => tc.id)).toEqual([2])
    expect(problemFor({ staff: false, group: "17" }, split).testCases.map((tc) => tc.id)).toEqual([1])
  })

  it("shows a Student with no Group none of them", () => {
    expect(problemFor({ staff: false }, split).testCases).toEqual([])
    expect(problemFor({ staff: false, group: null }, split).testCases).toEqual([])
  })

  it("shows staff every Group's cases", () => {
    expect(problemFor({ staff: true }, split).testCases).toHaveLength(3)
  })

  it("withholds another Group's visible case from a Student's result", () => {
    const view = gradeResultFor({ staff: false, group: "18" }, graded([res(1), res(2)]), split)
    expect(view.results[0]).toEqual(withheld(res(1)))
    expect(view.results[1]).toEqual(res(2))
  })
})
