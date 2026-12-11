// Checking one Lab submission (SPEC_Lab_Grader §5–6, #159): the pack's steps
// become ONE Runner job (the Runner deletes its job folder after each request,
// so a build and the runs of what it built must share it), then the reply is
// read step by step — `needs`, io `match`, io-check `detect`, run `parse`,
// gcc warnings — into `result_json`, with hints, the tail comment and the
// automatic rubric score. Every step runs; `needs` is applied when reading
// (a run whose build failed just fails fast in the Runner).
import { normalizeOutput } from "@/lib/graded-quizzes/scoring"
import { createHash } from "node:crypto"
import { isGitHubPack, type Detect, type IoCase, type LabPack, type LabStep, type MatchMode } from "./pack"
import type { CommitTally } from "./commits"
import { appliedPenalties, packPenalties } from "./penalty"
import { scoreRubric, type CheckCaseDetail, type IoCaseDetail, type StepOutcome } from "./rubric"
import {
  RunnerUnavailableError,
  type LabRunner,
  type RunnerPriority,
  type RunnerIdentity,
  type RunnerStep,
  type RunnerStepResult,
} from "./runner"
import { findHints, tailComment } from "./source"
import type { LabFile } from "./upload"

export interface LabResult {
  identity: RunnerIdentity
  steps: Record<string, StepOutcome>
  hints: string[]
  /** Only when the pack shows it (`show_tail_comment`); "" = none. */
  tail_comment?: string
  auto_score: Record<string, number>
  auto_total: number
  manual_pending: string[]
  /** The Pack Penalties that apply (#214), in pack order; absent in a result checked before them. */
  penalties?: string[]
  /** A GitHub pack's `required_files` the commit lacks (#215), in pack order; absent for an upload Lab. */
  missing_files?: string[]
  /** A GitHub send's commits per member and with no known author (#216); absent for an upload. */
  commits?: CommitTally
  /** Per-Student rubric items' points by member user id (#216) — read through `commits.ts#resultFor`. */
  member_score?: Record<string, Record<string, number>>
}

/** One Runner step's full output, for the log file (never in the result). */
export type LabStepLog = RunnerStepResult & { step: string }

export interface LabCheck {
  result: LabResult
  logs: LabStepLog[]
  /** A GitHub pack's required files as text (#215) — what the reviewer reads; absent for an upload Lab. */
  files?: Record<string, LabFile>
}

/** A required file kept for the reviewer only up to this size (the Runner still gets it whole). */
const REVIEW_FILE_MAX = 200 * 1024

/**
 * The files a job gets and the code hints read, from what was sent. An upload:
 * only the pack's own file names (one named like an overlay file — the
 * instructor's test program — never replaces it). A repository (#215): every
 * file but its `.grader/` (a fake build there never decides the result), then
 * the overlay copied over it; its required files are the code read.
 */
function jobFiles(pack: LabPack, overlay: Record<string, Uint8Array>, files: Record<string, Uint8Array>) {
  if (!isGitHubPack(pack)) {
    const submitted = pack.files.filter((f) => f.name in files).map((f) => [f.name, files[f.name]] as const)
    return { job: [...Object.entries(overlay), ...submitted], code: submitted, missing: null }
  }
  const repo = Object.entries(files).filter(([name]) => name !== ".grader" && !name.startsWith(".grader/"))
  const job = new Map([...repo, ...Object.entries(overlay)])
  const code = pack.github.requiredFiles.filter((name) => name in files).map((name) => [name, files[name]] as const)
  return { job: [...job], code, missing: pack.github.requiredFiles.filter((name) => !(name in files)) }
}

/** The required files as text for the reviewer; a binary, non-UTF-8 or huge one is left out. */
function reviewFiles(code: (readonly [string, Uint8Array])[]): Record<string, LabFile> {
  const out: Record<string, LabFile> = {}
  for (const [name, bytes] of code) {
    if (bytes.length > REVIEW_FILE_MAX || bytes.includes(0)) continue
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes)
      out[name] = { text, sha256: createHash("sha256").update(new TextEncoder().encode(text)).digest("hex") }
    } catch {
      // not text — the Runner has it, the reviewer doesn't need it
    }
  }
  return out
}

/** The tail comment kept in the result — the instructor reads it; a novel stays in the file. */
const TAIL_COMMENT_MAX = 1000
const SANITIZER = /ERROR: (?:Address|Leak)Sanitizer|runtime error:/
const VALGRIND_ERROR_EXIT = 99

export async function checkSubmission(
  bundle: { pack: LabPack; overlay: Record<string, Uint8Array> },
  files: Record<string, Uint8Array>,
  runner: LabRunner,
  priority: RunnerPriority = "lab",
  /** A GitHub send's commit counts (#216): scores the per-Student items and is kept in the result. */
  commits?: CommitTally,
): Promise<LabCheck> {
  const { pack, overlay } = bundle
  const plan = pack.steps.map((step) => ({ step, runs: runnerSteps(step, pack) }))
  const { job, code, missing } = jobFiles(pack, overlay, files)
  const encoded: Record<string, string> = {}
  for (const [name, bytes] of job) {
    encoded[name] = Buffer.from(bytes).toString("base64")
  }
  const reply = await runner.run({
    files: encoded,
    steps: plan.flatMap((p) => p.runs),
    output_max_kb: pack.limits.outputMaxKb,
    stop_on_fail: false,
    priority,
  })
  const byId = new Map(reply.steps.map((r) => [r.id, r]))

  const steps: Record<string, StepOutcome> = {}
  const logs: LabStepLog[] = []
  for (const { step, runs } of plan) {
    if (step.needs && steps[step.needs]?.ok !== true) {
      steps[step.id] = { ok: null, skipped: `needs ${step.needs}` }
      continue
    }
    const results = runs.map((r) => {
      const result = byId.get(r.id)
      if (!result) throw new RunnerUnavailableError(`ไม่มีผลของ step "${r.id}"`)
      logs.push({ ...result, step: step.id })
      return result
    })
    steps[step.id] = readStep(step, results, pack)
  }

  const source = code
    .map(([, bytes]) => new TextDecoder().decode(bytes)) // drops a UTF-8 BOM
    .join("\n")
  return {
    result: {
      identity: reply.identity,
      steps,
      hints: findHints(pack.hints, source),
      ...(pack.showTailComment ? { tail_comment: tailComment(source).slice(0, TAIL_COMMENT_MAX) } : {}),
      ...scoreRubric(pack.rubric, steps, commits?.by_member),
      penalties: appliedPenalties(packPenalties(pack), steps),
      ...(missing ? { missing_files: missing } : {}),
      ...(commits ? { commits } : {}),
    },
    logs,
    ...(missing ? { files: reviewFiles(code) } : {}),
  }
}

// ── The Runner job ────────────────────────────────────────────────────────────
/** The Runner step id of one case of an io / io-check step (its log's id too). */
export const caseRunId = (step: LabStep, c: IoCase) => `${step.id}:${c.id}`
/** A bin with no folder (`lab`) runs from the job folder, not $PATH. */
const binPath = (bin: string) => (bin.includes("/") ? bin : `./${bin}`)

/** The cases an io step runs, or an io-check step re-runs (its `cases` step's). */
export function casesOf(step: LabStep, pack: LabPack): IoCase[] {
  if (step.kind === "io") return step.cases
  if (step.kind === "io-check") {
    const io = pack.steps.find((s) => s.id === step.cases)
    return io?.kind === "io" ? io.cases : []
  }
  return []
}

/** The time limit each of a step's runs gets: its own, else the pack's for its kind. */
export function stepTimeoutS(step: LabStep, { limits }: LabPack): number {
  if (step.timeoutS !== null) return step.timeoutS
  if (step.kind === "build") return limits.buildTimeoutS
  // A wrapper (Valgrind) is slow: its own limit when the pack sets one.
  if (step.kind === "io-check" && step.wrapper.length) return limits.valgrindTimeoutS ?? limits.runTimeoutS
  return limits.runTimeoutS
}

function runnerSteps(step: LabStep, pack: LabPack): RunnerStep[] {
  const timeout_s = stepTimeoutS(step, pack)
  switch (step.kind) {
    case "build":
      return [{ id: step.id, argv: ["bash", "-c", step.cmd], timeout_s, write: true }]
    case "run":
      return [{ id: step.id, argv: step.argv, timeout_s }]
    case "io":
    case "io-check": {
      const argv = step.kind === "io" ? [binPath(step.bin)] : [...step.wrapper, binPath(step.bin)]
      return casesOf(step, pack).map((c) => ({ id: caseRunId(step, c), argv, stdin: c.stdin, timeout_s }))
    }
  }
}

// ── Reading the reply ─────────────────────────────────────────────────────────
function readStep(step: LabStep, results: RunnerStepResult[], pack: LabPack): StepOutcome {
  switch (step.kind) {
    case "build":
      return readBuild(results[0], step.countWarnings)
    case "io":
      return readIo(step.cases, results, step.match)
    case "io-check":
      return readIoCheck(casesOf(step, pack), results, step.detect)
    case "run":
      return step.parse === "pass-lines" ? readPassLines(results[0]) : readExitCode(results[0])
  }
}

const countLines = (text: string, marker: string) => text.split("\n").filter((l) => l.includes(marker)).length
const finished = (r: RunnerStepResult) => r.exit === 0 && r.killed === null

/** gcc-warnings: `: warning:` / `: error:` lines in stderr. */
function readBuild(r: RunnerStepResult, countWarnings: boolean): StepOutcome {
  return {
    ok: finished(r),
    ...(countWarnings ? { warnings: countLines(r.stderr, ": warning:") } : {}),
    errors: countLines(r.stderr, ": error:"),
    killed: r.killed,
  }
}

/** §5.4 is the Graded Quiz rule: CRLF → LF, lines trimmed, runs of spaces made one, blank lines dropped. */
const normalizeLines = normalizeOutput

function matches(lines: string[], expect: string, mode: MatchMode): boolean {
  const want = normalizeLines(expect).join(" ")
  const last = lines.at(-1)
  switch (mode) {
    case "last-line-endswith":
      return last !== undefined && (last === want || last.endsWith(` ${want}`))
    case "last-line-equals":
      return last === want
    case "contains-line":
      return lines.includes(want)
  }
}

function readIo(cases: IoCase[], results: RunnerStepResult[], mode: MatchMode): StepOutcome {
  const detail: Record<string, IoCaseDetail> = {}
  cases.forEach((c, i) => {
    const r = results[i]
    const lines = normalizeLines(r.stdout)
    detail[c.id] = {
      passed: r.killed === null && matches(lines, c.expect, mode),
      exit: r.exit,
      killed: r.killed,
      last_line: lines.at(-1) ?? "",
    }
  })
  const failed_ids = cases.filter((c) => !detail[c.id].passed).map((c) => c.id)
  const passed = cases.length - failed_ids.length
  return { ok: failed_ids.length === 0, all_pass: failed_ids.length === 0, passed, total: cases.length, failed_ids, detail }
}

function readIoCheck(cases: IoCase[], results: RunnerStepResult[], detect: Detect): StepOutcome {
  const detail: Record<string, CheckCaseDetail> = {}
  cases.forEach((c, i) => {
    const r = results[i]
    // A run killed before it finished checked nothing: it isn't clean.
    const report =
      r.killed !== null ||
      (detect === "sanitizer" ? SANITIZER.test(r.stdout + "\n" + r.stderr) : r.exit === VALGRIND_ERROR_EXIT)
    detail[c.id] = { report, exit: r.exit, killed: r.killed }
  })
  const report_cases = cases.filter((c) => detail[c.id].report).map((c) => c.id)
  return { ok: true, clean: report_cases.length === 0, report_cases, detail }
}

function readExitCode(r: RunnerStepResult): StepOutcome {
  return { ok: finished(r), exit: r.exit, killed: r.killed }
}

const RESULT_LINE = /^\[(PASS|FAIL)\]\s+(\S+)/
const SUMMARY_LINE = /^passed\s+(\d+)\s*\/\s*(\d+)$/

/** `[PASS] id …` / `[FAIL] id …` and `passed N/M`; a check with no [PASS] line failed. */
function readPassLines(r: RunnerStepResult): StepOutcome {
  let passed_ids: string[] = []
  const failed_ids: string[] = []
  let summary: { total: number } | null = null
  for (const line of normalizeLines(r.stdout)) {
    const m = RESULT_LINE.exec(line)
    if (m) {
      const list = m[1] === "PASS" ? passed_ids : failed_ids
      if (!list.includes(m[2])) list.push(m[2])
      continue
    }
    const s = SUMMARY_LINE.exec(line)
    if (s) summary = { total: Number(s[2]) }
  }
  // A check with a [FAIL] line failed, whatever else it printed.
  passed_ids = passed_ids.filter((id) => !failed_ids.includes(id))
  const total = summary?.total ?? passed_ids.length + failed_ids.length
  const ok = finished(r)
  return {
    ok,
    exit: r.exit,
    killed: r.killed,
    all_pass: ok && summary !== null && failed_ids.length === 0 && passed_ids.length === total,
    passed: passed_ids.length,
    total,
    passed_ids,
    failed_ids,
    no_sanitizer_report: !SANITIZER.test(r.stdout + "\n" + r.stderr),
  }
}
