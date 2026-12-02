// Unit Check (#169, CONTEXT "Unit Check"): the Student's code is loaded, then
// the Unit Test Code's Test Items are checked one at a time in file order,
// stopping at the first that fails. This module is pure: it builds the Python
// harness program, reads what that program reported, and turns the report into
// grading results. The Piston adapter (piston.ts) only sends and receives.
//
// The harness reports on stdout with lines tagged by a per-run random nonce;
// anything else on stdout is the Student's own output. A report without the
// nonce-tagged `done` line means the program ended early (exit, os._exit, a
// timeout) — the Test Item in progress fails. The nonce and both codes reach
// the harness on stdin, read in full before the Student's code runs, so the
// program file holds neither. The Student's code runs in the harness's
// process, so this is not tamper-proof against code that inspects the
// harness's memory (accepted, #168); it closes exit and forged reports.
import type { TestResult, UnitCheckReport, UnitFailure, UnitFailureKind } from "@/types"
import { allItemsPassed } from "./unit-text"

// The harness program — fixed; everything per run comes on stdin
// (harnessInput). Both codes are data, never concatenated as source, so error
// lines refer to the Student's own code ("<student>") and the Unit Test Code
// runs under "<tests>". Piston cuts a run off at ~1 KB of stdout or stderr
// (staff's log is capped for that reason), so the report is compact (one short
// tagged line per passing Test Item), the Student's prints are captured in
// memory, and every text is capped.
export const UNIT_HARNESS = String.raw`import ast, io, json, linecache, os, sys, traceback

def _unit_check():
    data = json.loads(sys.stdin.read())
    nonce, student, tests = data["nonce"], data["student"], data["tests"]
    del data
    sys.stdin = io.StringIO("")
    out = os.dup(1)

    # Piston kills a run past ~1 KB of stdout; the failure line shrinks to fit
    # what the pass lines left (room is always kept for the done line).
    budget = [1000]

    def emit(s):
        b = s.encode("utf-8")
        budget[0] -= len(b)
        os.write(out, b)

    def cut(s, n):
        s = str(s)
        return s if len(s) <= n else s[:n] + "..."

    class Capture:
        def __init__(self):
            self.parts = []
            self.size = 0
        def write(self, s):
            s = str(s)
            if self.size < 2000:
                self.parts.append(s[: 2000 - self.size])
                self.size += len(s)
            return len(s)
        def flush(self):
            pass
        def isatty(self):
            return False
        def text(self):
            return "".join(self.parts)

    printed = Capture()
    traces = []

    def finish():
        log = ""
        text = printed.text()
        if text:
            log += "--- stdout ---\n" + cut(text, 300) + "\n"
        if traces:
            log += "--- traceback ---\n" + cut(traces[0], 500) + "\n"
        emit("\n" + nonce + " done\n")
        try:
            os.write(2, log.encode("utf-8"))
        except Exception:
            pass
        os._exit(0)

    def student_line(exc):
        if isinstance(exc, SyntaxError):
            return exc.lineno if exc.filename == "<student>" else None
        line = None
        for frame in traceback.extract_tb(exc.__traceback__):
            if frame.filename == "<student>":
                line = frame.lineno
        return line

    def fail(item, kind, exc=None, message=None):
        report = {"item": item, "kind": kind}
        if message is not None:
            report["message"] = cut(message, 300)
        if exc is not None:
            report["type"] = cut(type(exc).__name__, 60)
            text = exc.msg if isinstance(exc, SyntaxError) else exc
            report["error"] = cut(text, 200)
            line = student_line(exc)
            if line:
                report["line"] = line
            traces.append("".join(traceback.format_exception(type(exc), exc, exc.__traceback__)))
        while True:
            line = "\n" + nonce + " fail " + json.dumps(report, ensure_ascii=False) + "\n"
            longest = max(("message", "error"), key=lambda k: len(report.get(k, "")))
            if len(line.encode("utf-8")) <= budget[0] - 20 or len(report.get(longest, "")) <= 10:
                break
            report[longest] = report[longest][: len(report[longest]) // 2] + "..."
        emit(line)
        finish()

    for name, source in (("<student>", student), ("<tests>", tests)):
        linecache.cache[name] = (len(source), None, source.splitlines(True), name)

    try:
        tree = ast.parse(tests, "<tests>")
    except SyntaxError as exc:
        fail(0, "tests", exc)

    def has_assert(node):
        return any(isinstance(n, ast.Assert) for n in ast.walk(node))

    plan = []
    for node in tree.body:
        if isinstance(node, ast.FunctionDef) and node.name.startswith("test_"):
            plan.append(("test", node))
        elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            plan.append(("setup", node))
        elif has_assert(node):
            plan.append(("item", node))
        else:
            plan.append(("setup", node))
    items = sum(1 for kind, _ in plan if kind != "setup")
    emit("\n" + nonce + " items " + str(items) + "\n")

    sys.stdout = printed
    sys.stderr = printed
    ns = {"__name__": "__main__", "__builtins__": __builtins__}
    try:
        exec(compile(student, "<student>", "exec"), ns)
    except SystemExit:
        fail(0, "ended")
    except BaseException as exc:
        fail(0, "load", exc)
    emit("\n" + nonce + " loaded\n")

    number = 0
    for kind, node in plan:
        code = compile(ast.Module(body=[node], type_ignores=[]), "<tests>", "exec")
        if kind == "setup":
            try:
                exec(code, ns)
            except BaseException as exc:
                if number < items:
                    if isinstance(exc, SystemExit):
                        fail(number + 1, "ended")
                    fail(number + 1, "setup", exc)
            continue
        number += 1
        try:
            exec(code, ns)
            if kind == "test":
                ns[node.name]()
        except SystemExit:
            fail(number, "ended")
        except AssertionError as exc:
            frames = traceback.extract_tb(exc.__traceback__)
            if frames and frames[-1].filename == "<tests>":
                fail(number, "assertion", message=str(exc) if exc.args else None)
            fail(number, "error", exc)
        except BaseException as exc:
            fail(number, "error", exc)
        emit("\n" + nonce + " pass " + str(number) + "\n")
    finish()

_unit_check()
`

// The harness's stdin for one run — read in full before the Student's code runs.
export function harnessInput(studentCode: string, unitTestCode: string, nonce: string): string {
  return JSON.stringify({ nonce, student: studentCode, tests: unitTestCode })
}

export const NO_TEST_ITEM_ERROR = "โค้ดทดสอบต้องมี assert หรือฟังก์ชัน test_ อย่างน้อย 1 ข้อ"

// How many Test Items Unit Test Code holds (#171) — a lexical reading, no
// runner, following the harness's `plan` above line by line: a top-level
// `def test_…` is one; any other top-level statement (with its indented block,
// its `else:` / `except:` arms and lines closing a bracket) is one when it holds
// an `assert`; a block under another `def`, `async def`, `class` or decorator is
// setup. Comments are ignored. The exact count stays the harness's (an assert
// inside a string still counts here — the editor is not meant to parse Python);
// a live test pins the two together.
export function countTestItems(unitTestCode: string): number {
  let count = 0
  let setupBlock = false
  let counted = false
  for (const raw of unitTestCode.split("\n")) {
    const line = raw.replace(/#.*/, "")
    if (!line.trim()) continue
    if (!/^\s/.test(line) && !/^(else|elif|except|finally)\b|^[)\]}]/.test(line)) {
      // A new top-level statement.
      if (/^def\s+test_/.test(line)) {
        count++
        setupBlock = true
        counted = true
        continue
      }
      setupBlock = /^(def|async\s+def|class)\b|^@/.test(line)
      counted = false
    }
    if (!setupBlock && !counted && /\bassert\b/.test(line)) {
      count++
      counted = true
    }
  }
  return count
}

// Saving needs at least one Test Item (#171).
export function hasTestItem(unitTestCode: string): boolean {
  return countTestItems(unitTestCode) > 0
}

// What the harness program left behind (Piston's run phase).
export interface HarnessRun {
  stdout: string
  stderr: string
  status?: string | null // Piston: "TO" = time limit
  message?: string | null
}

const KINDS: readonly UnitFailureKind[] = [
  "assertion",
  "error",
  "setup",
  "load",
  "ended",
  "timeout",
  "tests",
  "runner",
  "output",
]

function nonNegativeInt(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= 0
}

// A reported failure, field by field — anything malformed is dropped.
function readFailure(json: string): UnitFailure | null {
  let raw: unknown
  try {
    raw = JSON.parse(json)
  } catch {
    return null
  }
  if (typeof raw !== "object" || raw === null) return null
  const r = raw as Record<string, unknown>
  if (!nonNegativeInt(r.item) || !KINDS.includes(r.kind as UnitFailureKind)) return null
  const failure: UnitFailure = { item: r.item, kind: r.kind as UnitFailureKind }
  if (typeof r.message === "string") failure.message = r.message
  if (typeof r.type === "string") failure.errorType = r.type
  if (typeof r.error === "string") failure.errorMessage = r.error
  if (nonNegativeInt(r.line) && r.line > 0) failure.line = r.line
  return failure
}

function timedOut(run: HarnessRun): boolean {
  return run.status === "TO" || /time limit/i.test(run.message ?? "")
}

// Piston kills a run past ~1 KB of stdout — the report itself outgrew it
// (about 55 Test Items); the Student's own prints are captured, so it isn't them.
function outputLimited(run: HarnessRun): boolean {
  return run.status === "OL" || /length exceeded/i.test(run.message ?? "")
}

function endedKind(run: HarnessRun): UnitFailureKind {
  if (timedOut(run)) return "timeout"
  return outputLimited(run) ? "output" : "ended"
}

// Read the harness's report. Only lines tagged with this run's nonce count;
// the rest of stdout is the Student's own output (staff log only).
export function parseUnitHarnessOutput(run: HarnessRun, nonce: string): UnitCheckReport {
  const tag = `${nonce} `
  let items: number | null = null
  let loaded = false
  let passing = 0
  let failure: UnitFailure | null = null
  let done = false
  const own: string[] = []
  for (const line of run.stdout.split("\n")) {
    if (!line.startsWith(tag)) {
      if (line.trim()) own.push(line)
      continue
    }
    const rest = line.slice(tag.length)
    if (rest.startsWith("items ")) {
      const n = Number(rest.slice(6))
      if (nonNegativeInt(n)) items = n
    } else if (rest === "loaded") loaded = true
    else if (rest.startsWith("pass ")) {
      // One line per passing Test Item, in order 1, 2, 3…
      if (Number(rest.slice(5)) === passing + 1) passing += 1
    }
    else if (rest.startsWith("fail ")) failure = failure ?? readFailure(rest.slice(5))
    else if (rest === "done") done = true
  }

  const count = items ?? 0
  passing = Math.min(passing, count)
  if (failure) {
    if (failure.item > 0) passing = Math.min(passing, failure.item - 1)
  } else if (!done && !(loaded && count > 0 && passing >= count)) {
    // (Every Test Item reported its own tagged pass line — an exit in a
    // trailing setup statement after the last one doesn't count, as a failing
    // one doesn't.)
    // Ended before the check finished: the Test Item in progress fails.
    failure = {
      item: loaded ? passing + 1 : 0,
      kind: endedKind(run),
    }
  }

  const log = [own.length ? `--- stdout (direct) ---\n${own.join("\n")}` : "", run.stderr.trim()]
    .filter(Boolean)
    .join("\n")
  return { items: count, passing, failure, log }
}

// The runner could not be reached — nothing was checked.
export function runnerFailureReport(message: string, items = 0): UnitCheckReport {
  return { items, passing: 0, failure: { item: 0, kind: "runner" }, log: message }
}

// A Unit Problem's score: score × Passing Run ÷ Test Items, rounded down to
// 2 decimals (CONTEXT "Passing Run"); no Test Item = 0.
export function unitCheckScore(score: number, report: UnitCheckReport): number {
  if (report.items === 0) return 0
  if (allItemsPassed(report)) return score
  return Math.floor((score * report.passing * 100) / report.items) / 100
}

// The report as grading results: one per passing Test Item (id = its number),
// then the failing one carrying `unitFailure`. The staff log rides on the last.
export function unitCheckResults(report: UnitCheckReport): TestResult[] {
  const results: TestResult[] = []
  for (let k = 1; k <= report.passing; k++) {
    results.push({ testCaseId: k, passed: true, actualOutput: "", expectedOutput: "", executionTime: 0 })
  }
  if (report.failure) {
    results.push({
      testCaseId: report.failure.item,
      passed: false,
      actualOutput: "",
      expectedOutput: "",
      executionTime: 0,
      errored: report.failure.kind !== "assertion",
      unitFailure: report.failure,
    })
  }
  const last = results[results.length - 1]
  if (last && report.log) last.error = report.log
  return results
}
