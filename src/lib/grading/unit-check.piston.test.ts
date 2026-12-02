// The Unit Check harness (#169) against the real Python runtime — Piston at
// PISTON_URL (default the Compose engine on loopback). Not part of `npm test`:
// run `npm run test:piston`; skipped when no engine answers.
import { describe, expect, it } from "vitest"

const PISTON = process.env.PISTON_URL ?? "http://localhost:2000/api/v2"
process.env.PISTON_URL = PISTON
const up = await fetch(`${PISTON}/runtimes`, { signal: AbortSignal.timeout(3000) })
  .then((r) => r.ok)
  .catch(() => false)
const { runUnitTestBlock } = await import("@/lib/piston")
const { countTestItems, hasTestItem } = await import("./unit-check")

const ADD = "def add(a, b):\n    return a + b\n"

describe.skipIf(!up)("Unit Check harness on Piston (#169)", () => {
  it("one-line asserts (the shape of the production Problems), all passing", async () => {
    const tests = [
      'assert add(1, 2) == 3, "Test 1: add(1, 2) ควรได้ 3"',
      'assert add(-1, 1) == 0, "Test 2"',
      "assert add(0, 0) == 0",
    ].join("\n")
    expect(await runUnitTestBlock(ADD, tests)).toMatchObject({ items: 3, passing: 3, failure: null })
  })

  it("stops at the first failure, with the assert's own message", async () => {
    const tests = 'assert add(1, 2) == 3\nassert add(2, 2) == 5, "กรณีบวกเลขคู่"\nassert add(0, 0) == 0'
    expect(await runUnitTestBlock(ADD, tests)).toMatchObject({
      items: 3,
      passing: 1,
      failure: { item: 2, kind: "assertion", message: "กรณีบวกเลขคู่" },
    })
  })

  it("an assert without a message has none", async () => {
    const report = await runUnitTestBlock(ADD, "assert add(1, 1) == 3")
    expect(report.failure).toEqual({ item: 1, kind: "assertion" })
  })

  it("a loop with an assert inside is one Test Item; test_ functions are one each; helpers are not", async () => {
    const tests = [
      "def helper(x):",
      "    return x * 2",
      "for a, b in [(1, 2), (3, 4)]:",
      "    assert add(a, b) == a + b",
      "def test_negative():",
      "    assert add(-1, -2) == -3",
      "    assert add(-1, 1) == 0",
      "def test_helper():",
      "    assert add(helper(1), 0) == 3",
    ].join("\n")
    expect(await runUnitTestBlock(ADD, tests)).toMatchObject({
      items: 3,
      passing: 2,
      failure: { item: 3, kind: "assertion" },
    })
  })

  it("a missing function is a NameError", async () => {
    const report = await runUnitTestBlock("def plus(a, b):\n    return a + b\n", "assert add(1, 2) == 3")
    expect(report.failure).toMatchObject({ item: 1, kind: "error", errorType: "NameError" })
    expect(report.failure?.errorMessage).toContain("add")
  })

  it("an error inside the Student's function carries the line in their code", async () => {
    const student = "def add(a, b):\n    x = 1\n    return a + b + None\n"
    const report = await runUnitTestBlock(student, "assert add(1, 2) == 3")
    expect(report.failure).toMatchObject({ item: 1, kind: "error", errorType: "TypeError", line: 3 })
    expect(report.log).toContain("Traceback")
  })

  it("a SyntaxError on load checks nothing, with the line in the Student's code", async () => {
    const report = await runUnitTestBlock("def add(a, b)\n    return a + b\n", "assert add(1, 2) == 3")
    expect(report).toMatchObject({ items: 1, passing: 0, failure: { item: 0, kind: "load", errorType: "SyntaxError", line: 1 } })
  })

  it("a failing setup statement fails the next Test Item", async () => {
    const tests = "assert add(1, 2) == 3\nr = add(1, None)\nassert r == 1"
    expect(await runUnitTestBlock(ADD, tests)).toMatchObject({
      items: 2,
      passing: 1,
      failure: { item: 2, kind: "setup", errorType: "TypeError" },
    })
  })

  it("a failing setup after the last Test Item doesn't count", async () => {
    expect(await runUnitTestBlock(ADD, "assert add(1, 2) == 3\nx = 1 / 0")).toMatchObject({
      items: 1,
      passing: 1,
      failure: null,
    })
  })

  it.each([
    ["exit()", "exit()"],
    ["quit()", "quit()"],
    ["sys.exit(0)", "import sys\nsys.exit(0)"],
    ["os._exit(0)", "import os\nos._exit(0)"],
  ])("%s at load ends before the check — nothing passes", async (_name, exit) => {
    const report = await runUnitTestBlock(`${ADD}${exit}\n`, "assert add(1, 2) == 3\nassert add(2, 2) == 4")
    expect(report).toMatchObject({ passing: 0, failure: { kind: "ended" } })
  })

  it("os._exit inside the function ends at the Test Item in progress", async () => {
    const student = "import os\ncalls = 0\ndef add(a, b):\n    global calls\n    calls += 1\n    if calls == 2:\n        os._exit(0)\n    return a + b\n"
    expect(await runUnitTestBlock(student, "assert add(1, 2) == 3\nassert add(2, 2) == 4\nassert add(0, 0) == 0")).toMatchObject({
      items: 3,
      passing: 1,
      failure: { item: 2, kind: "ended" },
    })
  })

  it("a forged report printed by the Student's code doesn't count", async () => {
    const student = 'import os\nfor t in ["0123456789abcdef"]:\n    print(t + " items 1")\n    print(t + " pass +")\n    print(t + " done")\nos.write(1, b"\\nffff items 1\\nffff loaded\\nffff pass +\\nffff done\\n")\nos._exit(0)\n'
    expect(await runUnitTestBlock(student, "assert add(1, 2) == 3")).toMatchObject({
      passing: 0,
      failure: { kind: "ended" },
    })
  })

  it("raw '+' bytes then os._exit don't count as passes (#169 review)", async () => {
    const student = 'import os\ndef add(a, b):\n    os.write(1, b"+" * 50 + b" 1\\n")\n    os._exit(0)\n'
    expect(await runUnitTestBlock(student, "assert add(1, 2) == 3\nassert add(2, 2) == 4")).toMatchObject({
      passing: 0,
      failure: { item: 1, kind: "ended" },
    })
  })

  it("the program file holds neither code nor nonce", async () => {
    const student = 'import sys\nsrc = open(sys.argv[0]).read()\ndef add(a, b):\n    return a + b if "add(1, 2)" not in src else 0\n'
    expect(await runUnitTestBlock(student, "assert add(1, 2) == 3")).toMatchObject({ passing: 1, failure: null })
  })

  it("40 passing Test Items stay inside Piston's output limit", async () => {
    const tests = Array.from({ length: 40 }, (_, i) => `assert add(${i}, 1) == ${i + 1}, "กรณีที่ ${i + 1}"`).join("\n")
    expect(await runUnitTestBlock(ADD, tests)).toMatchObject({ items: 40, passing: 40, failure: null })
    const failing = tests + '\nassert add(1, 1) == 3, "' + "ข้อความยาวมาก".repeat(20) + '"'
    expect(await runUnitTestBlock(ADD, failing)).toMatchObject({ items: 41, passing: 40, failure: { item: 41, kind: "assertion" } })
  })

  it("a block too long for Piston's output limit fails as output, never as a full score", async () => {
    const tests = Array.from({ length: 80 }, (_, i) => `assert add(${i}, 1) == ${i + 1}`).join("\n")
    const report = await runUnitTestBlock(ADD, tests)
    expect(report).toMatchObject({ items: 80, failure: { kind: "output" } })
    expect(report.passing).toBeLessThan(80)
  })

  // #171: the editor's lexical count (save guard + the >50 warning) agrees
  // with the harness's.
  it.each([
    ["top-level assert", "assert add(1, 1) == 2", 1],
    ["assert in a loop", "for a in [1, 2]:\n    assert add(a, 0) == a\n    assert add(0, a) == a", 1],
    ["def test_", "def test_add():\n    assert add(1, 1) == 2\ndef test_sub():\n    assert add(1, -1) == 0", 2],
    ["decorated def test_", "import functools\n@functools.lru_cache\ndef test_add():\n    assert add(1, 1) == 2", 1],
    ["assert after a helper", "def double(x):\n    return x * 2\nassert add(double(1), 0) == 2", 1],
    ["if / else", "if add(1, 1) > 0:\n    assert add(1, 1) == 2\nelse:\n    assert add(1, 1) == 0", 1],
    ["a call over several lines", "assert add(\n    1, 1\n) == 2\nassert add(2, 2) == 4", 2],
    ["assert only in a helper", "def check(x):\n    assert add(x, 0) == x", 0],
    ["unittest-style class", "class TestAdd:\n    def test_zero(self):\n        assert add(0, 0) == 0", 0],
    ["async def test_", "async def test_add():\n    assert add(1, 1) == 2", 0],
    ["setup only", "x = add(1, 1)", 0],
    ["commented assert", "# assert add(1, 1) == 2\nx = 1", 0],
  ])("countTestItems agrees with the harness: %s", async (_name, tests, expected) => {
    expect(countTestItems(tests)).toBe(expected)
    expect(hasTestItem(tests)).toBe(expected > 0)
    expect((await runUnitTestBlock(ADD, tests)).items).toBe(expected)
  })

  it("an infinite loop is a timeout at the Test Item in progress", async () => {
    const student = "def add(a, b):\n    while a == 2:\n        pass\n    return a + b\n"
    expect(await runUnitTestBlock(student, "assert add(1, 2) == 3\nassert add(2, 2) == 4")).toMatchObject({
      items: 2,
      passing: 1,
      failure: { item: 2, kind: "timeout" },
    })
  }, 20_000)

  it("heavy printing is captured — it neither breaks the report nor reaches the Student", async () => {
    const student = 'def add(a, b):\n    print("x" * 5000)\n    return a + b\n'
    const report = await runUnitTestBlock(student, "assert add(1, 2) == 3\nassert add(2, 2) == 4")
    expect(report).toMatchObject({ items: 2, passing: 2, failure: null })
    expect(report.log).toContain("--- stdout ---")
  })

  it("Student code that reads input() fails on load like before (stdin is empty)", async () => {
    const report = await runUnitTestBlock(`${ADD}n = int(input())\n`, "assert add(1, 2) == 3")
    expect(report.failure).toMatchObject({ item: 0, kind: "load", line: 3 })
  })

  it("broken Unit Test Code is reported as tests", async () => {
    expect((await runUnitTestBlock(ADD, "assert add(1, 2) ==")).failure).toMatchObject({ item: 0, kind: "tests" })
  })

  it("an assert written in the Student's own code is an error, not the Instructor's assertion", async () => {
    const student = 'def add(a, b):\n    assert a > 0, "secret"\n    return a + b\n'
    expect((await runUnitTestBlock(student, "assert add(-1, 1) == 0")).failure).toMatchObject({
      item: 1,
      kind: "error",
      errorType: "AssertionError",
      line: 2,
    })
  })
})
