import { describe, it, expect } from "vitest"
import { gradeSubmission, type CodeRunner, type GradableProblem } from "./index"
import type { TestResult, UnitCheckReport } from "@/types"

// A fake CodeRunner — the second adapter that earns the seam. Grading is
// tested with no network and no module mocking; we script the runner's output.
function fakeRunner(opts: {
  testCases?: (cases: { id: number }[]) => TestResult[]
  unit?: UnitCheckReport
}): CodeRunner {
  return {
    async runTestCases(_code, cases) {
      return opts.testCases ? opts.testCases(cases) : []
    },
    async runUnitTestBlock() {
      return opts.unit ?? { items: 1, passing: 1, failure: null, log: "" }
    },
  }
}

function ioProblem(over: Partial<GradableProblem> = {}): GradableProblem {
  return {
    problemType: "io",
    language: "python",
    score: 30,
    unitTestCode: "",
    blacklist: [],
    whitelist: [],
    testCases: [
      { id: 1, input: "", expectedOutput: "A", isHidden: false, score: 20 },
      { id: 2, input: "", expectedOutput: "B", isHidden: true, score: 10 },
    ],
    ...over,
  }
}

const pass = (id: number, expected: string): TestResult => ({
  testCaseId: id,
  passed: true,
  actualOutput: expected,
  expectedOutput: expected,
  executionTime: 0,
})
const fail = (id: number, expected: string): TestResult => ({
  testCaseId: id,
  passed: false,
  actualOutput: "x",
  expectedOutput: expected,
  executionTime: 0,
})

describe("gradeSubmission", () => {
  it("io: every case runs, hidden too — a test run scores what a submit would", async () => {
    // Hiding a case keeps its content from Students (an LLM can't be handed it),
    // not from testing: the Student View shows a hidden case as pass/fail only.
    const runner = fakeRunner({ testCases: () => [pass(1, "A"), pass(2, "B")] })
    const result = await gradeSubmission(ioProblem(), "print('A')", runner)
    expect(result.pointsEarned).toBe(30)
    expect(result.pointsMax).toBe(30)
    expect(result.results).toHaveLength(2)
  })

  it("io passes every case to the runner shaped {id,input,expectedOutput,isHidden}", async () => {
    let seen: { id: number; isHidden: boolean }[] = []
    const runner = fakeRunner({
      testCases: (cases) => {
        seen = cases as { id: number; isHidden: boolean }[]
        return [pass(1, "A"), pass(2, "B")]
      },
    })
    await gradeSubmission(ioProblem(), "print('A')", runner)
    expect(seen.map((c) => [c.id, c.isHidden])).toEqual([[1, false], [2, true]])
  })

  it("io per-case scoring sums the passing cases' scores", async () => {
    const runner = fakeRunner({ testCases: () => [pass(1, "A"), fail(2, "B")] })
    const result = await gradeSubmission(ioProblem(), "print('A')", runner)
    expect(result.pointsEarned).toBe(20)
    expect(result.pointsMax).toBe(30)
  })

  it("io test-case score defaults to 10 when unset", async () => {
    const problem = ioProblem({
      testCases: [{ id: 1, input: "", expectedOutput: "A", isHidden: false }],
    })
    const runner = fakeRunner({ testCases: () => [pass(1, "A")] })
    const result = await gradeSubmission(problem, "print('A')", runner)
    expect(result.pointsEarned).toBe(10)
    expect(result.pointsMax).toBe(10)
  })

  describe("unit mode — Unit Check (#169)", () => {
    const unit = (score: number) => ioProblem({ problemType: "unit", score, unitTestCode: "assert add(1,2)==3" })
    const report = (over: Partial<UnitCheckReport>): UnitCheckReport => ({
      items: 8,
      passing: 8,
      failure: null,
      log: "",
      ...over,
    })

    it("every Test Item passing → the full score", async () => {
      const result = await gradeSubmission(unit(25), "x", fakeRunner({ unit: report({}) }))
      expect(result).toMatchObject({ pointsEarned: 25, pointsMax: 25, totalTests: 8, passedTests: 8 })
      expect(result.results.map((r) => [r.testCaseId, r.passed])).toEqual(
        [1, 2, 3, 4, 5, 6, 7, 8].map((k) => [k, true])
      )
      expect(result.feedback).toBe("ผ่านทุกข้อ!")
    })

    it("a Passing Run of k of n → score × k ÷ n, rounded down to 2 decimals", async () => {
      const failure = { item: 6, kind: "assertion" as const, message: "กรณีลิสต์ว่าง" }
      const result = await gradeSubmission(
        unit(10),
        "x",
        fakeRunner({ unit: report({ items: 8, passing: 5, failure, log: "Traceback…" }) })
      )
      expect(result).toMatchObject({ pointsEarned: 6.25, pointsMax: 10, totalTests: 8, passedTests: 5 })
      const last = result.results[result.results.length - 1]
      expect(last).toMatchObject({ testCaseId: 6, passed: false, unitFailure: failure, error: "Traceback…" })
      expect(result.feedback).toContain("5/8")
    })

    it("rounds down: 10 × 2 ÷ 3 = 6.66", async () => {
      const failure = { item: 3, kind: "error" as const }
      const result = await gradeSubmission(unit(10), "x", fakeRunner({ unit: report({ items: 3, passing: 2, failure }) }))
      expect(result.pointsEarned).toBe(6.66)
    })

    it("a load error → 0, reported as the only result", async () => {
      const failure = { item: 0, kind: "load" as const, errorType: "SyntaxError", line: 7 }
      const result = await gradeSubmission(unit(10), "x", fakeRunner({ unit: report({ passing: 0, failure }) }))
      expect(result.pointsEarned).toBe(0)
      expect(result.results).toEqual([expect.objectContaining({ testCaseId: 0, passed: false, unitFailure: failure })])
    })

    it("a premature end or a timeout keeps the Passing Run before it", async () => {
      for (const kind of ["ended", "timeout"] as const) {
        const failure = { item: 3, kind }
        const result = await gradeSubmission(unit(10), "x", fakeRunner({ unit: report({ items: 4, passing: 2, failure }) }))
        expect(result.pointsEarned).toBe(5)
      }
    })

    it("no Test Item → 0", async () => {
      const result = await gradeSubmission(unit(10), "x", fakeRunner({ unit: report({ items: 0, passing: 0 }) }))
      expect(result).toMatchObject({ pointsEarned: 0, results: [] })
    })
  })

  it("blacklist violation: scores zero without running code; io pointsMax = all cases", async () => {
    let ran = false
    const runner = fakeRunner({ testCases: () => { ran = true; return [] } })
    const problem = ioProblem({ blacklist: ["sorted"] })
    const result = await gradeSubmission(problem, "x = sorted(lst)", runner)
    expect(result.pointsEarned).toBe(0)
    expect(result.pointsMax).toBe(30) // all cases, not just visible
    expect(result.feedback).toContain("ละเมิดนโยบาย")
    expect(ran).toBe(false)
  })

  it("whitelist violation in unit mode: pointsMax = problem.score, code not run", async () => {
    let ran = false
    const problem = ioProblem({ problemType: "unit", score: 25, whitelist: ["def"] })
    const runner: CodeRunner = {
      async runTestCases() { return [] },
      async runUnitTestBlock() { ran = true; return { items: 1, passing: 1, failure: null, log: "" } },
    }
    const result = await gradeSubmission(problem, "x = 1 + 1", runner)
    expect(result.pointsEarned).toBe(0)
    expect(result.pointsMax).toBe(25)
    expect(ran).toBe(false)
  })

  it("io mode passes the problem's language through to the runner", async () => {
    let seenLanguage: string | undefined
    const runner: CodeRunner = {
      async runTestCases(_code, _cases, language) {
        seenLanguage = language
        return [pass(1, "A")]
      },
      async runUnitTestBlock() {
        return { items: 1, passing: 1, failure: null, log: "" }
      },
    }
    await gradeSubmission(ioProblem({ language: "c" }), "int main(){}", runner)
    expect(seenLanguage).toBe("c")
  })

  it("all pass → 'ผ่านทุก test case!' feedback", async () => {
    const runner = fakeRunner({ testCases: () => [pass(1, "A")] })
    const result = await gradeSubmission(ioProblem(), "print('A')", runner)
    expect(result.feedback).toBe("ผ่านทุก test case!")
  })
})
