export interface TestCase {
  id: number
  input: string
  expectedOutput: string
  isHidden: boolean
}

// The testCaseId of a result for the whole program rather than one Test Case:
// a compile failure (io) or the unit block.
export const PROGRAM_RESULT_ID = 0

export interface TestResult {
  testCaseId: number
  passed: boolean
  actualOutput: string
  expectedOutput: string
  executionTime: number
  error?: string
  // The program didn't run cleanly — compile failure, non-zero exit, signal,
  // or the runner itself failed — so its output was never compared. Lets
  // Reference verification tell 🔴 error from ⚠️ mismatch (#85).
  errored?: boolean
  // Set on a result the Student View withheld from a Student (hidden case):
  // pass/fail only, expected/actual/error are blanked (#71, #84).
  hidden?: boolean
  // Unit Check (#169): set on the failing Test Item's result (testCaseId = its
  // number; 0 when nothing could be checked — load error, broken tests, runner).
  unitFailure?: UnitFailure
}

// Why a Unit Check stopped (CONTEXT "Unit Check"):
//  assertion — an assert of the Unit Test Code was false
//  error     — a Test Item raised an error
//  setup     — a setup statement before the Test Item raised an error
//  load      — the Student's code failed while loading (nothing checked)
//  ended     — the program ended before the check finished (exit, quit, …)
//  timeout   — the program ran out of time
//  tests     — the Unit Test Code itself is broken (staff's problem)
//  runner    — the code runner could not be reached
export type UnitFailureKind =
  | "assertion"
  | "error"
  | "setup"
  | "load"
  | "ended"
  | "timeout"
  | "tests"
  | "runner"
  | "output" // the report outgrew the runner's output limit (too many Test Items)

export interface UnitFailure {
  item: number
  kind: UnitFailureKind
  message?: string // the assert's own message
  errorType?: string
  errorMessage?: string
  line?: number // the line in the Student's own code the error came from
}

// What the code runner returns for one Unit Check. `log` (the program's own
// output + the traceback) is for course staff only.
export interface UnitCheckReport {
  items: number
  passing: number // the Passing Run
  failure: UnitFailure | null
  log: string
}

export interface GradeResult {
  pointsEarned: number
  pointsMax: number
  totalTests: number
  passedTests: number
  results: TestResult[]
  feedback: string
  // Present (non-empty) only when code policy blocked grading; the grade route
  // uses this to skip persisting a Submission for a policy violation.
  policyViolations?: string[]
}

// `run` = visible Test Cases only, nothing stored; `submit` = all cases + a Submission.
export type GradeMode = "run" | "submit"

// Body of POST /api/grade. The language is not sent — the route uses the
// Problem's (server-authoritative).
export interface SubmissionRequest {
  problemId: number
  code: string
  mode: GradeMode
}
