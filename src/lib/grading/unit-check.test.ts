import { describe, expect, it } from "vitest"
import { UNIT_HARNESS, countTestItems, harnessInput, parseUnitHarnessOutput, runnerFailureReport, unitCheckScore } from "./unit-check"

const N = "a1b2c3d4"
const pass = (k: number) => Array.from({ length: k }, (_, i) => `${N} pass ${i + 1}\n`).join("")
const run = (stdout: string, extra: { stderr?: string; status?: string; message?: string } = {}) =>
  parseUnitHarnessOutput({ stdout, stderr: extra.stderr ?? "", status: extra.status, message: extra.message }, N)

describe("parseUnitHarnessOutput (#169)", () => {
  it("every Test Item passing", () => {
    expect(run(`\n${N} items 3\n\n${N} loaded\n${pass(3)}${N} done\n`)).toEqual({
      items: 3,
      passing: 3,
      failure: null,
      log: "",
    })
  })

  it("stops at the first failure, with its detail", () => {
    const fail = JSON.stringify({ item: 3, kind: "assertion", message: "กรณีลิสต์ว่าง" })
    expect(run(`\n${N} items 5\n\n${N} loaded\n${pass(2)}${N} fail ${fail}\n\n${N} done\n`)).toMatchObject({
      items: 5,
      passing: 2,
      failure: { item: 3, kind: "assertion", message: "กรณีลิสต์ว่าง" },
    })
  })

  it("reads an error's type, message and Student-code line", () => {
    const fail = JSON.stringify({ item: 1, kind: "error", type: "TypeError", error: "bad operand", line: 4 })
    expect(run(`\n${N} items 2\n\n${N} loaded\n${N} fail ${fail}\n`).failure).toEqual({
      item: 1,
      kind: "error",
      errorType: "TypeError",
      errorMessage: "bad operand",
      line: 4,
    })
  })

  it("a load error checks nothing", () => {
    const fail = JSON.stringify({ item: 0, kind: "load", type: "SyntaxError", error: "invalid syntax", line: 7 })
    expect(run(`\n${N} items 4\n\n${N} fail ${fail}\n\n${N} done\n`)).toMatchObject({
      items: 4,
      passing: 0,
      failure: { item: 0, kind: "load", line: 7 },
    })
  })

  it("no done line → the program ended early, at the Test Item in progress", () => {
    expect(run(`\n${N} items 4\n\n${N} loaded\n${pass(2)}`).failure).toEqual({ item: 3, kind: "ended" })
  })

  it("ended during load → nothing checked", () => {
    expect(run(`\n${N} items 4\n`).failure).toEqual({ item: 0, kind: "ended" })
  })

  it("Piston's time limit → timeout", () => {
    expect(run(`\n${N} items 4\n\n${N} loaded\n${pass(1)}`, { status: "TO" }).failure).toEqual({
      item: 2,
      kind: "timeout",
    })
  })

  it("Piston's output limit → output (the report outgrew it), not the Student's exit", () => {
    expect(run(`\n${N} items 70\n\n${N} loaded\n${pass(3)}`, { status: "OL", message: "stdout length exceeded" }).failure).toEqual({
      item: 4,
      kind: "output",
    })
  })

  it("ended after the last Test Item passed (a trailing setup) still counts every item", () => {
    expect(run(`\n${N} items 2\n\n${N} loaded\n${pass(2)}`)).toMatchObject({ passing: 2, failure: null })
  })

  it("pass lines count only in order — a bare '+' or a skipped number counts nothing", () => {
    expect(run(`\n${N} items 3\n\n${N} loaded\n${N} pass +++\n`)).toMatchObject({
      passing: 0,
      failure: { item: 1, kind: "ended" },
    })
    expect(run(`\n${N} items 3\n\n${N} loaded\n${N} pass 1\n${N} pass 3\n`)).toMatchObject({
      passing: 1,
      failure: { item: 2, kind: "ended" },
    })
  })

  it("a forged report line without this run's nonce is the Student's own output", () => {
    const report = run(`deadbeef items 1\ndeadbeef pass 1\ndeadbeef done\n${N} done\n`)
    expect(report).toMatchObject({ items: 0, passing: 0 })
    expect(report.log).toContain("deadbeef done")
  })

  it("a malformed failure line is ignored (and the run ends as ended)", () => {
    expect(run(`\n${N} items 2\n\n${N} loaded\n${N} fail {"item":"x"}\n`).failure).toEqual({
      item: 1,
      kind: "ended",
    })
  })

  it("an unknown failure kind is ignored", () => {
    const fail = JSON.stringify({ item: 1, kind: "shell" })
    expect(run(`\n${N} items 1\n\n${N} loaded\n${N} fail ${fail}\n`).failure?.kind).toBe("ended")
  })

  it("keeps stderr (the harness's staff log) for staff", () => {
    expect(run(`\n${N} items 1\n\n${N} loaded\n${pass(1)}${N} done\n`, { stderr: "--- stdout ---\nhi\n" }).log).toBe(
      "--- stdout ---\nhi"
    )
  })
})

describe("unitCheckScore", () => {
  const r = (items: number, passing: number) => ({ items, passing, failure: null, log: "" })
  it("score × Passing Run ÷ Test Items, rounded down to 2 decimals", () => {
    expect(unitCheckScore(10, r(8, 5))).toBe(6.25)
    expect(unitCheckScore(10, r(3, 1))).toBe(3.33)
    expect(unitCheckScore(10, r(3, 2))).toBe(6.66)
    expect(unitCheckScore(10, r(10, 7))).toBe(7)
    expect(unitCheckScore(10, r(4, 4))).toBe(10)
    expect(unitCheckScore(10, r(0, 0))).toBe(0)
  })
})

describe("harnessInput", () => {
  it("the nonce and both codes travel on stdin as data; the program file holds none of them", () => {
    expect(JSON.parse(harnessInput('print("STUDENT")', "assert TESTS", "abc123"))).toEqual({
      nonce: "abc123",
      student: 'print("STUDENT")',
      tests: "assert TESTS",
    })
    expect(UNIT_HARNESS).not.toMatch(/abc123|STUDENT|TESTS/)
  })
})

describe("runnerFailureReport", () => {
  it("nothing checked; the reason goes to staff", () => {
    expect(runnerFailureReport("ECONNREFUSED")).toEqual({
      items: 0,
      passing: 0,
      failure: { item: 0, kind: "runner" },
      log: "ECONNREFUSED",
    })
  })
})

describe("countTestItems — the harness's count, read lexically (#171)", () => {
  it.each([
    ["one-line asserts", "assert f(1) == 1\nassert f(2) == 2\nassert f(3) == 3", 3],
    ["a loop is one Test Item", "for a in [1, 2]:\n    assert f(a) == a\n    assert f(a) > 0", 1],
    ["each def test_ is one", "def test_a():\n    assert f(1) == 1\n    assert f(2) == 2\ndef test_b():\n    assert f(3) == 3", 2],
    ["helpers, classes and setup don't count", "def h(x):\n    assert x\nclass T:\n    def test_x(self):\n        assert 1\nx = f(1)\nassert x == 1", 1],
    ["if / else is one statement", "if f(1) > 0:\n    assert f(1) == 1\nelse:\n    assert f(1) == 0", 1],
    ["a call spread over lines is one", "assert f(\n    1\n) == 1\nassert f(2) == 2", 2],
    ["comments and blank lines", "# assert f(0)\n\nassert f(1) == 1  # one", 1],
    ["none", "x = 1", 0],
  ])("%s", (_name, code, n) => {
    expect(countTestItems(code)).toBe(n)
  })
})
