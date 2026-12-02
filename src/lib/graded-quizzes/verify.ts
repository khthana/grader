// Verification of a Graded Quiz Version (ADR 0015, #141): the one rule for
// whether its programs are what the file says. Each trace Variant and each mcq
// `verify` goes to the Verifier (`verifier.ts`); `judgeProgram` reads the
// steps in order — compile → run twice (same output, exit 0) → -O2 → ASan +
// UBSan → Valgrind → the expected output, normalized exactly as Students are
// scored (`scoring.ts#normalizeOutput`). A warning never fails a program; it
// is reported. The Verifier unreachable is `pending`, never `failed`; the
// Verifier refusing a program (too long, a bad request) is `failed`.
import type { GradedQuizContent } from "./import"
import type { VerifyStatus } from "./repository"
import { lineDiff, normalizeOutput, type TraceLine } from "./scoring"
import {
  getQuizVerifier,
  VerifierRejectedError,
  VerifierUnavailableError,
  type QuizVerifier,
  type VerifierCheck,
  type VerifierRebuild,
  type VerifierReply,
  type VerifierRun,
  type VerifierToolchain,
} from "./verifier"

export type VerifyStep = "compile" | "run" | "o2" | "sanitize" | "valgrind" | "expected"

export type Expectation =
  | { check: "stdout"; expected: string }
  | { check: "compile-ok" }
  | { check: "compile-error"; errorContains: string }

export interface ProgramJudgement {
  ok: boolean
  /** The first step that failed; null when it passed. */
  failedStep: VerifyStep | null
  message: string
  warnings: string[]
  /** The compiler's or the run's own words, when a step failed on them. */
  detail: string
  /** The expected output against the actual, when the last step failed. */
  diff: TraceLine[] | null
  /**
   * Steps the Verifier skipped because an earlier one plainly failed (#178),
   * in order. Absent on reports made before it.
   */
  notRun?: VerifyStep[]
}

export interface ProgramReport extends ProgramJudgement {
  questionId: string
  /** The trace Variant; null for an mcq `verify`. */
  variantId: string | null
  check: VerifierCheck
}

export interface VerifyReport {
  status: VerifyStatus
  /** Why it is pending (the Verifier unreachable); null otherwise. */
  message: string | null
  toolchain: VerifierToolchain | null
  programs: ProgramReport[]
  verifiedAt: string
}

const DETAIL_MAX = 4000
const clip = (s: string) => (s.length > DETAIL_MAX ? `${s.slice(0, DETAIL_MAX)}\n…` : s)
const SANITIZER_REPORT = /runtime error:|Sanitizer/

function fail(step: VerifyStep, message: string, warnings: string[], detail = "", diff: TraceLine[] | null = null) {
  return { ok: false, failedStep: step, message, warnings, detail: clip(detail), diff }
}

/** Why a run is not a clean run, or null. */
function runProblem(r: VerifierRun): string | null {
  if (r.timedOut) return "รันเกินเวลา 5 วินาที"
  if (r.truncated) return "output เกิน 64 KB"
  if (r.exitCode !== 0) return `จบด้วย exit code ${r.exitCode}`
  return null
}

const NOT_RUN_MESSAGE = "Verifier ไม่ได้รันขั้นนี้"

/**
 * The steps after the two plain runs, as keys of `VerifierReply.runs`. The
 * service skips them after a plain failure (`verifier/server.py#plainly_failed`
 * — keep the two in step; a skipped step this judge reaches fails, #178).
 */
const RUN_STEPS = ["o2", "sanitize", "valgrind"] as const

/** Steps the Verifier skipped for a `stdout` check — none for a compile-only one. */
function stepsNotRun(reply: VerifierReply, expectation: Expectation): VerifyStep[] {
  if (expectation.check !== "stdout") return []
  if (!reply.runs) return reply.compile.ok ? [] : ["run", ...RUN_STEPS]
  const runs = reply.runs
  return RUN_STEPS.filter((step) => runs[step] === null)
}

/** One program's steps against what the file claims. */
export function judgeProgram(reply: VerifierReply, expectation: Expectation): ProgramJudgement {
  return { ...judgeSteps(reply, expectation), notRun: stepsNotRun(reply, expectation) }
}

function judgeSteps(reply: VerifierReply, expectation: Expectation): ProgramJudgement {
  const warnings = reply.compile.warnings
  const compileErr = reply.compile.stderr
  if (expectation.check === "compile-error") {
    if (reply.compile.ok) return fail("compile", "compile ผ่าน แต่ข้อนี้อ้างว่า compile ไม่ผ่าน", warnings)
    if (!compileErr.includes(expectation.errorContains)) {
      return fail("compile", `ข้อความ error ไม่มี "${expectation.errorContains}"`, warnings, compileErr)
    }
    return { ok: true, failedStep: null, message: "compile ไม่ผ่านตามที่ระบุ", warnings, detail: "", diff: null }
  }
  if (!reply.compile.ok) return fail("compile", "compile ไม่ผ่าน", warnings, compileErr)
  if (expectation.check === "compile-ok") {
    return { ok: true, failedStep: null, message: "compile ผ่าน", warnings, detail: "", diff: null }
  }

  const runs = reply.runs
  if (!runs) return fail("run", "Verifier ไม่ได้รันโปรแกรม", warnings)
  const { run1, run2, o2, sanitize, valgrind } = runs
  if (!run2) {
    const problem = runProblem(run1)
    return fail("run", problem ?? NOT_RUN_MESSAGE, warnings, problem ? run1.stderr : "")
  }
  for (const r of [run1, run2]) {
    const problem = runProblem(r)
    if (problem) return fail("run", problem, warnings, r.stderr)
  }
  if (run1.stdout !== run2.stdout) {
    return fail("run", "รัน 2 ครั้งได้ผลต่างกัน — ผลไม่คงที่", warnings, "", lineDiff(normalizeOutput(run1.stdout), normalizeOutput(run2.stdout)))
  }
  /** A rebuild must compile, run cleanly (no sanitizer report) and print what the plain build did. */
  const rebuildFailure = (step: "o2" | "sanitize", label: string, r: VerifierRebuild | null) => {
    if (!r) return fail(step, NOT_RUN_MESSAGE, warnings)
    if (!r.compile.ok || !r.run) return fail(step, `compile ด้วย ${label} ไม่ผ่าน`, warnings, r.compile.stderr)
    if (step === "sanitize" && SANITIZER_REPORT.test(r.run.stderr)) {
      return fail(step, `${label} รายงานปัญหา`, warnings, r.run.stderr)
    }
    const problem = runProblem(r.run)
    if (problem) return fail(step, `${label}: ${problem}`, warnings, r.run.stderr)
    if (r.run.stdout !== run1.stdout) {
      const diff = lineDiff(normalizeOutput(run1.stdout), normalizeOutput(r.run.stdout))
      return fail(step, `${label} ได้ผลต่างจากรันปกติ`, warnings, "", diff)
    }
    return null
  }
  const rebuilt = rebuildFailure("o2", "-O2", o2) ?? rebuildFailure("sanitize", "ASan/UBSan", sanitize)
  if (rebuilt) return rebuilt
  if (!valgrind) return fail("valgrind", NOT_RUN_MESSAGE, warnings)
  if (valgrind.timedOut || valgrind.exitCode !== 0) {
    return fail("valgrind", valgrind.timedOut ? "Valgrind รันเกินเวลา" : "Valgrind พบ error", warnings, valgrind.stderr)
  }
  const expected = normalizeOutput(expectation.expected)
  const actual = normalizeOutput(run1.stdout)
  if (expected.join("\n") !== actual.join("\n")) {
    return fail("expected", "ผลลัพธ์ไม่ตรงกับเฉลย", warnings, "", lineDiff(expected, actual))
  }
  return { ok: true, failedStep: null, message: "ผ่านทุกขั้น", warnings, detail: "", diff: null }
}

interface Program {
  questionId: string
  variantId: string | null
  source: string
  stdin: string
  expectation: Expectation
}

/** Every program a Version asks the Verifier about, in file order. */
export function programsToVerify(content: GradedQuizContent): Program[] {
  return content.sections.flatMap((s) =>
    s.questions.flatMap((q): Program[] => {
      if (q.type === "trace") {
        return q.variants.map((v) => ({
          questionId: q.id,
          variantId: v.id,
          source: v.code,
          stdin: v.stdin,
          expectation: { check: "stdout", expected: v.expected },
        }))
      }
      if (q.type !== "mcq" || !q.verify || !q.code) return []
      const v = q.verify
      const expectation: Expectation =
        "stdout" in v
          ? { check: "stdout", expected: v.stdout }
          : v.compile === "ok"
            ? { check: "compile-ok" }
            : { check: "compile-error", errorContains: v.errorContains }
      return [{ questionId: q.id, variantId: null, source: q.code, stdin: "", expectation }]
    })
  )
}

/** Programs sent at once — the service builds two at a time. */
const CONCURRENCY = 2

/** Verify every program of a Version. Never throws for the Verifier being down — that is `pending`. */
export async function verifyContent(
  content: GradedQuizContent,
  verifier: QuizVerifier = getQuizVerifier(),
  now: Date = new Date()
): Promise<VerifyReport> {
  const programs = programsToVerify(content)
  const verifiedAt = now.toISOString()
  if (programs.length === 0) return { status: "not-needed", message: null, toolchain: null, programs: [], verifiedAt }

  const flags = content.language?.flags ?? ""
  const replies: VerifierReply[] = new Array(programs.length)
  let next = 0
  try {
    await Promise.all(
      Array.from({ length: Math.min(CONCURRENCY, programs.length) }, async () => {
        while (next < programs.length) {
          const i = next++
          const p = programs[i]
          replies[i] = await verifier.verify({ source: p.source, flags, stdin: p.stdin, check: p.expectation.check })
        }
      })
    )
  } catch (err) {
    if (err instanceof VerifierUnavailableError) {
      return { status: "pending", message: err.message, toolchain: null, programs: [], verifiedAt }
    }
    if (err instanceof VerifierRejectedError) {
      return { status: "failed", message: err.message, toolchain: null, programs: [], verifiedAt }
    }
    throw err
  }

  const reports = programs.map(
    (p, i): ProgramReport => ({
      questionId: p.questionId,
      variantId: p.variantId,
      check: p.expectation.check,
      ...judgeProgram(replies[i], p.expectation),
    })
  )
  return {
    status: reports.every((r) => r.ok) ? "passed" : "failed",
    message: null,
    toolchain: replies[0].toolchain,
    programs: reports,
    verifiedAt,
  }
}
