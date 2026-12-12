import { PROGRAM_RESULT_ID, type GradeResult, type TestResult, type UnitFailure } from "@/types"
import type { ProblemType } from "./problem-type"
import { casesForGroup } from "./test-set"

// Student View (#84): the one place that decides what a viewer may see of a
// Problem or a GradeResult. Staff (of this course) see everything raw; a
// Student never sees a hidden Test Case (#71, PRD.md #22), the Unit Test Code
// (the grader's answer key), or anything a unit run prints (#79) — only its
// Unit Check report (#169). Callers pass the
// viewer's course access and never branch on `staff` to redact.

export interface Viewer {
  staff: boolean
  // A Student's current Group, for a Split Test Set (#225). Missing = no Group:
  // a Student then sees none of a Split Problem's cases (fails closed).
  group?: string | null
}

interface ViewableProblem {
  problemType: ProblemType
  unitTestCode: string
  testCases: Array<{ id: number; isHidden: boolean; groupKey?: string }>
}

// `unitTestCode` is present for staff only.
export type ProblemView<T extends ViewableProblem> = Omit<T, "unitTestCode"> &
  Partial<Pick<T, "unitTestCode">>

// The Test Cases shown on the problem page as samples — to every viewer; staff
// see the hidden ones in the editor.
export function sampleTestCases<C extends { isHidden: boolean }>(problem: { testCases: C[] }): C[] {
  return problem.testCases.filter((tc) => !tc.isHidden)
}

export function problemFor<T extends ViewableProblem>(viewer: Viewer, problem: T): ProblemView<T> {
  if (viewer.staff) return problem
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { unitTestCode, ...rest } = problem
  // Only the Student's own Group's cases of a Split Test Set (#225).
  const own = casesForGroup(problem.testCases, viewer.group ?? null)
  return { ...rest, testCases: sampleTestCases({ testCases: own }) }
}

// A Student's GradeResult keeps scores, feedback and every pass/fail; what a
// result may show beyond that depends on where it came from:
//  - a visible io case: everything.
//  - the io compile failure: the gcc error (the student's own code) — never output.
//  - a unit Test Item (#169): its number, and for the failing one the assert's
//    message, why it failed and the line in the Student's own code — never
//    what the program printed, the traceback, or any line of the Unit Test Code.
//  - anything else — a hidden case, an unknown id: pass/fail only.
//    Any output could leak the hidden input or answer (a program can echo stdin
//    to stderr; unit code runs beside the tests, so it can print their values).
// The stored Submission keeps the full results for staff.
export function gradeResultFor(
  viewer: Viewer,
  result: GradeResult,
  problem: Pick<ViewableProblem, "problemType" | "testCases">
): GradeResult {
  if (viewer.staff) return result
  const isUnit = problem.problemType === "unit"
  const own = { testCases: casesForGroup(problem.testCases, viewer.group ?? null) }
  const shown = new Set(isUnit ? [] : sampleTestCases(own).map((tc) => tc.id))
  const view = (r: TestResult): TestResult => {
    if (isUnit) return unitItemFor(r)
    if (shown.has(r.testCaseId)) return r
    if (!isUnit && r.testCaseId === PROGRAM_RESULT_ID) {
      return { ...r, expectedOutput: "", actualOutput: "" }
    }
    return {
      testCaseId: r.testCaseId,
      passed: r.passed,
      executionTime: r.executionTime,
      expectedOutput: "",
      actualOutput: "",
      hidden: true,
    }
  }
  return { ...result, results: result.results.map(view) }
}

// One unit Test Item for a Student, built field by field (fails closed).
function unitItemFor(r: TestResult): TestResult {
  const item: TestResult = {
    testCaseId: r.testCaseId,
    passed: r.passed,
    executionTime: r.executionTime,
    expectedOutput: "",
    actualOutput: "",
  }
  const f = r.unitFailure
  if (!r.passed && f) item.unitFailure = unitFailureFor(f)
  return item
}

// The broken-tests and runner reasons carry no detail for a Student.
function unitFailureFor(f: UnitFailure): UnitFailure {
  const shown: UnitFailure = { item: f.item, kind: f.kind }
  if (f.kind === "tests" || f.kind === "runner" || f.kind === "output") return shown
  if (f.kind === "assertion" && f.message !== undefined) shown.message = f.message
  if (f.errorType !== undefined) shown.errorType = f.errorType
  if (f.errorMessage !== undefined) shown.errorMessage = f.errorMessage
  if (f.line !== undefined) shown.line = f.line
  return shown
}
