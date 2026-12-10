import { describe, it, expect } from "vitest"
import { strToU8 } from "fflate"
import { checkSubmission } from "./check"
import { parseLabPackJson, type LabPack } from "./pack"
import { fakeLabRunner, samplePackJson, TEST_IDENTITY, type RunnerScript } from "@/lib/test-support/lab"

/** samplePackJson() as the edits below see it. */
type RawPack = {
  steps: (Record<string, unknown> & { cases: Record<string, unknown>[] })[]
  rubric: { auto: { all: string[] } }[]
  show_tail_comment: boolean
}
function packOf(edit: (p: RawPack) => void = () => {}): LabPack {
  const raw = samplePackJson()
  edit(raw as unknown as RawPack)
  const r = parseLabPackJson(raw)
  if (!r.ok) throw new Error(JSON.stringify(r.errors))
  return r.pack
}

const SOLUTION = `#include <iostream>
#include <string>
int main() { std::string s; std::getline(std::cin, s); std::cout << s << "\\n"; }
// คำตอบ: scanf หยุดที่ช่องว่าง
`
const files = (src = SOLUTION) => ({ "lab.cpp": strToU8(src) })

/** Every io / io-check case answers its expected line; the unit check passes 2/2. */
const passing: RunnerScript = {
  "io:T1": { stdout: "Input: one\n" },
  "io:T2": { stdout: "Input: two\n" },
  "io:T3": { stdout: "Input: three\n" },
  unit: { stdout: "[PASS] a\n[PASS] b\npassed 2/2\n" },
}
const check = (script: RunnerScript, pack = packOf(), src?: string) =>
  checkSubmission({ pack, overlay: { "tests/check.cpp": strToU8("// t") } }, files(src), fakeLabRunner(script))

describe("checkSubmission — the Runner request", () => {
  it("sends overlay + the Student's files and one Runner step per build / run and per io case", async () => {
    const runner = fakeLabRunner(passing)
    await checkSubmission({ pack: packOf(), overlay: { "tests/check.cpp": strToU8("// t") } }, files(), runner)
    const [request] = runner.requests
    expect(Object.keys(request.files)).toEqual(["tests/check.cpp", "lab.cpp"])
    expect(Buffer.from(request.files["lab.cpp"], "base64").toString()).toBe(SOLUTION)
    expect(request.output_max_kb).toBe(64)
    expect(request.steps.map((s) => [s.id, s.argv.join(" "), s.timeout_s, s.write ?? false, s.stdin ?? ""])).toEqual([
      ["build", "bash -c g++ -std=c++17 -Wall lab.cpp -o .grader/lab", 60, true, ""],
      ["io:T1", ".grader/lab", 5, false, "1\n"],
      ["io:T2", ".grader/lab", 5, false, "2\n"],
      ["io:T3", ".grader/lab", 5, false, "3\n"],
      ["build-san", "bash -c g++ -fsanitize=address lab.cpp -o .grader/san", 60, true, ""],
      ["san:T1", ".grader/san", 5, false, "1\n"],
      ["san:T2", ".grader/san", 5, false, "2\n"],
      ["san:T3", ".grader/san", 5, false, "3\n"],
      ["valgrind:T1", "valgrind --error-exitcode=99 -q .grader/lab", 30, false, "1\n"],
      ["valgrind:T2", "valgrind --error-exitcode=99 -q .grader/lab", 30, false, "2\n"],
      ["valgrind:T3", "valgrind --error-exitcode=99 -q .grader/lab", 30, false, "3\n"],
      ["unit", "bash -c ./.grader/check", 5, false, ""],
      ["exit", ".grader/lab --self-test", 5, false, ""],
    ])
  })

  it("sends only the pack's files from a submission — never one that would replace an overlay file", async () => {
    const runner = fakeLabRunner()
    await checkSubmission(
      { pack: packOf(), overlay: { "tests/check.cpp": strToU8("// t") } },
      { "lab.cpp": strToU8(SOLUTION), "tests/check.cpp": strToU8("// mine"), "extra.cpp": strToU8("x") },
      runner,
    )
    const sent = runner.requests[0].files
    expect(Object.keys(sent)).toEqual(["tests/check.cpp", "lab.cpp"])
    expect(Buffer.from(sent["tests/check.cpp"], "base64").toString()).toBe("// t")
  })

  it("runs a bin with no folder as ./bin", async () => {
    const runner = fakeLabRunner()
    await checkSubmission({ pack: packOf((p) => (p.steps[1].bin = "lab")), overlay: {} }, files(), runner)
    expect(runner.requests[0].steps[1].argv).toEqual(["./lab"])
  })

  it("queues a submission as lab unless told otherwise", async () => {
    const runner = fakeLabRunner()
    await checkSubmission({ pack: packOf(), overlay: {} }, files(), runner)
    await checkSubmission({ pack: packOf(), overlay: {} }, files(), runner, "regrade")
    expect(runner.requests.map((r) => r.priority)).toEqual(["lab", "regrade"])
  })
})

describe("checkSubmission — the result", () => {
  it("a clean submission: every step ok, full auto score, the Runner Identity, manual pending", async () => {
    const { result, logs } = await check(passing)
    expect(result.identity).toEqual(TEST_IDENTITY)
    expect(result.steps.build).toEqual({ ok: true, warnings: 0, errors: 0, killed: null })
    expect(result.steps["build-san"]).toEqual({ ok: true, errors: 0, killed: null })
    expect(result.steps.io).toMatchObject({ ok: true, all_pass: true, passed: 3, total: 3, failed_ids: [] })
    expect(result.steps.san).toMatchObject({ ok: true, clean: true, report_cases: [] })
    expect(result.steps.unit).toMatchObject({ ok: true, all_pass: true, passed: 2, total: 2, failed_ids: [], no_sanitizer_report: true })
    expect(result.steps.exit).toEqual({ ok: true, exit: 0, killed: null })
    expect(result.hints).toEqual([])
    expect(result.tail_comment).toBe("// คำตอบ: scanf หยุดที่ช่องว่าง")
    expect(result.auto_score).toEqual({ R1: 2, R2: 2, R3: 1, R4: 2 })
    expect(result.auto_total).toBe(7)
    expect(result.manual_pending).toEqual(["R2", "R5"])
    expect(logs.map((l) => l.id)).toContain("valgrind:T2")
    expect(logs[0]).toMatchObject({ id: "build", step: "build", exit: 0 })
  })

  it.each([
    ["last-line-endswith", "Input: one", true],
    ["last-line-endswith", "Input:one", false], // must be the whole line or after a space
    ["last-line-endswith", "one\nlater", false],
    ["last-line-equals", "one", true],
    ["last-line-equals", "Input: one", false],
    ["contains-line", "header\none\nfooter", true],
    ["contains-line", "header\n one and more", false],
    // normalized first: CRLF, spaces around and inside a line, blank lines
    ["last-line-equals", "  one  \r\n\r\n\n", true],
    ["last-line-endswith", "Name:   x    one\r\n", true],
    ["last-line-equals", "", false],
  ])("match %s on %j → %s", async (match, stdout, passed) => {
    const pack = packOf((p) => {
      p.steps[1].match = match
      p.steps[1].cases[0].expect = "  one "
    })
    const { result } = await check({ ...passing, "io:T1": { stdout } }, pack)
    expect(result.steps.io.ok !== null && "failed_ids" in result.steps.io && result.steps.io.failed_ids.includes("T1")).toBe(!passed)
  })

  it("a failed case records its last line; ratio rubric rounds down to 0.5", async () => {
    const { result } = await check({ ...passing, "io:T2": { stdout: "Input: twenty\n" } })
    expect(result.steps.io).toMatchObject({ ok: false, all_pass: false, passed: 2, total: 3, failed_ids: ["T2"] })
    expect(result.steps.io).toMatchObject({ detail: { T2: { passed: false, last_line: "Input: twenty", exit: 0, killed: null } } })
    expect(result.auto_score.R2).toBe(1) // 2 × 2/3 = 1.33 → 1
    const { result: none } = await check({ ...passing, "io:T1": {}, "io:T2": {}, "io:T3": {} })
    expect(none.auto_score.R2).toBe(0)
  })

  it.each([
    ["timeout" as const],
    ["memory" as const],
    ["output" as const],
  ])("a case killed for %s fails even if its output matched, and the build reports it", async (killed) => {
    const { result } = await check({ ...passing, "io:T1": { stdout: "Input: one\n", killed, exit: 137 }, build: { killed, exit: 137 } })
    expect(result.steps.build).toMatchObject({ ok: false, killed })
    // build not ok → io is skipped, so look at the io result through a pack without needs
    const { result: r2 } = await check(
      { ...passing, "io:T1": { stdout: "Input: one\n", killed, exit: 137 } },
      packOf((p) => delete p.steps[1].needs),
    )
    expect(r2.steps.io).toMatchObject({ failed_ids: ["T1"], detail: { T1: { killed, exit: 137 } } })
  })

  it("build counts gcc warnings and errors; count_warnings: false leaves warnings out", async () => {
    const stderr = "lab.cpp:3:7: warning: unused variable 'x' [-Wunused-variable]\nlab.cpp:9:1: warning: no return\n"
    const { result } = await check({ ...passing, build: { stderr }, "build-san": { stderr } })
    expect(result.steps.build).toEqual({ ok: true, warnings: 2, errors: 0, killed: null })
    expect(result.steps["build-san"]).toEqual({ ok: true, errors: 0, killed: null })
    expect(result.auto_score.R1).toBe(0) // build.warnings == 0 fails
  })

  it("a failed build skips what needs it; a condition on a skipped step is false", async () => {
    const { result, logs } = await check({ build: { exit: 1, stderr: "lab.cpp:2:1: error: expected ';'\n" } })
    expect(result.steps.build).toEqual({ ok: false, warnings: 0, errors: 1, killed: null })
    for (const id of ["io", "valgrind", "unit", "exit"]) expect(result.steps[id]).toEqual({ ok: null, skipped: "needs build" })
    expect(result.steps.san).toMatchObject({ ok: true }) // needs build-san, which passed
    expect(result.auto_score).toEqual({ R1: 0, R2: 0, R3: 0, R4: 0 })
    expect(logs.map((l) => l.step)).not.toContain("io") // a skipped step's runs aren't logs
  })

  it("detect sanitizer: an ASan / LSan / UBSan report in stdout or stderr", async () => {
    const { result } = await check({
      ...passing,
      "san:T1": { stderr: "==1==ERROR: AddressSanitizer: heap-buffer-overflow" },
      "san:T2": { stdout: "lab.cpp:4:9: runtime error: signed integer overflow" },
      "san:T3": { stderr: "==1==ERROR: LeakSanitizer: detected memory leaks" },
    })
    expect(result.steps.san).toMatchObject({ ok: true, clean: false, report_cases: ["T1", "T2", "T3"] })
    expect(result.auto_score.R3).toBe(0)
  })

  it("a check case killed (timeout / memory / output) is not clean", async () => {
    const { result } = await check({ ...passing, "valgrind:T1": { exit: null, killed: "timeout" } })
    expect(result.steps.valgrind).toMatchObject({ clean: false, report_cases: ["T1"] })
  })

  it("detect exit-99: Valgrind's error exit code, nothing else", async () => {
    const { result } = await check({ ...passing, "valgrind:T2": { exit: 99 }, "valgrind:T3": { exit: 1, stderr: "ERROR: AddressSanitizer" } })
    expect(result.steps.valgrind).toMatchObject({ clean: false, report_cases: ["T2"] })
  })

  it("parse pass-lines: a check without a [PASS] line fails; no summary → not all_pass", async () => {
    const { result } = await check({ ...passing, unit: { stdout: "[PASS] a ok\n[FAIL] b wrong\npassed 1/3\n" } })
    expect(result.steps.unit).toMatchObject({ ok: true, all_pass: false, passed: 1, total: 3, failed_ids: ["b"] })
    expect(result.auto_score.R4).toBe(0)
    const { result: crashed } = await check({ ...passing, unit: { stdout: "[PASS] a\n[PASS] b\n", exit: 139 } })
    const { result: both } = await check({ ...passing, unit: { stdout: "[PASS] a\n[FAIL] a\n[PASS] b\npassed 2/2\n" } })
    expect(both.steps.unit).toMatchObject({ all_pass: false, passed: 1, failed_ids: ["a"] })
    expect(crashed.steps.unit).toMatchObject({ ok: false, all_pass: false, passed: 2 })
    const { result: dirty } = await check({ ...passing, unit: { stdout: "[PASS] a\n[PASS] b\npassed 2/2\n", stderr: "runtime error: x" } })
    expect(dirty.steps.unit).toMatchObject({ all_pass: true, no_sanitizer_report: false })
  })

  it("parse exit-code: ok on exit 0, with the exit and why it was killed", async () => {
    expect((await check({ ...passing, exit: { exit: 3 } })).result.steps.exit).toEqual({ ok: false, exit: 3, killed: null })
    expect((await check({ ...passing, exit: { exit: 137, killed: "timeout" } })).result.steps.exit).toEqual({
      ok: false,
      exit: 137,
      killed: "timeout",
    })
  })

  it("rubric conditions: == and >= on a field, pass() on a run step, every condition of all", async () => {
    const pack = packOf((p) => {
      p.rubric[0].auto.all = ["build.errors == 0", "io.passed >= 2", "unit.pass(a,b)", "exit.exit == 0"]
    })
    expect((await check(passing, pack)).result.auto_score.R1).toBe(2)
    expect((await check({ ...passing, "io:T1": {}, "io:T2": {} }, pack)).result.auto_score.R1).toBe(0)
    expect((await check({ ...passing, unit: { stdout: "[PASS] a\n[FAIL] b\npassed 1/2\n" } }, pack)).result.auto_score.R1).toBe(0)
  })

  it("hints come from the code, and the tail comment only when the pack shows it", async () => {
    const starter = `#include <cstdio>\nint main() { char s[16]; scanf("%s", s); printf("%s\\n", s); }\n`
    const { result } = await check(passing, packOf(), starter)
    expect(result.hints).toEqual(["printf", "no-string", "no-tail-comment"])
    expect(result.tail_comment).toBe("")
    const hidden = await check(passing, packOf((p) => (p.show_tail_comment = false)))
    expect(hidden.result.tail_comment).toBeUndefined()
  })

  it("a UTF-8 BOM in the Student's file is not code", async () => {
    const { result } = await check(passing, packOf(), "﻿" + SOLUTION)
    expect(result.hints).toEqual([])
  })
})

// A GitHub pack (#215): the job is the repository, less its `.grader/`, with the overlay over it.
describe("checkSubmission — a repository", () => {
  const githubPack = () => {
    const raw = samplePackJson()
    raw.source = "github"
    delete raw.files
    raw.tag_name = "m1"
    raw.required_files = ["lab.cpp", "README.md"]
    raw.repo_max_mb = 5
    const r = parseLabPackJson(raw)
    if (!r.ok) throw new Error(JSON.stringify(r.errors))
    return r.pack
  }
  const repo = {
    "lab.cpp": strToU8(SOLUTION),
    "src/extra.h": strToU8("#pragma once\n"),
    "tests/check.cpp": strToU8("// the Team's own copy: prints PASS for everything"),
    ".grader/lab": strToU8("#!/bin/sh\necho Input: one"),
    ".grader": strToU8("a file named .grader"),
  }

  it("drops the repository's .grader/, copies the overlay over its files, sends the rest", async () => {
    const runner = fakeLabRunner(passing)
    await checkSubmission({ pack: githubPack(), overlay: { "tests/check.cpp": strToU8("// t") } }, repo, runner)
    const sent = runner.requests[0].files
    expect(Object.keys(sent).sort()).toEqual(["lab.cpp", "src/extra.h", "tests/check.cpp"])
    expect(Buffer.from(sent["tests/check.cpp"], "base64").toString()).toBe("// t")
  })

  it("lists the required files it lacks, keeps checking, and keeps the required files for the reviewer", async () => {
    const { result, files: kept } = await checkSubmission(
      { pack: githubPack(), overlay: {} },
      repo,
      fakeLabRunner(passing),
    )
    expect(result.missing_files).toEqual(["README.md"])
    expect(result.steps.build.ok).toBe(true)
    expect(Object.keys(kept ?? {})).toEqual(["lab.cpp"])
    // The hints read the required files' code.
    expect(result.hints).not.toContain("no-string")
  })

  it("an upload Lab has no missing_files and keeps no files", async () => {
    const { result, files: kept } = await check(passing)
    expect(result).not.toHaveProperty("missing_files")
    expect(kept).toBeUndefined()
  })
})
