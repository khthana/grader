import { describe, it, expect, vi, beforeEach } from "vitest"
import { runUnitTestBlock, runTestCases } from "./piston"

function mockPiston(response: { stdout: string; stderr: string; code: number }) {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ run: response }),
    })
  )
}

beforeEach(() => {
  vi.restoreAllMocks()
})

// `errored` (#85): the program didn't run cleanly, so its output was never
// compared — what Reference verification reads to tell 🔴 from ⚠️.
describe("runTestCases — errored", () => {
  const tc = { id: 1, input: "", expectedOutput: "9", isHidden: false }

  it("a clean run is not errored, even with stderr output", async () => {
    mockPiston({ stdout: "9\n", stderr: "DeprecationWarning", code: 0 })
    const [r] = await runTestCases("x", [tc])
    expect(r).toMatchObject({ passed: true, errored: false, error: "DeprecationWarning" })
  })

  it("a clean run with the wrong output fails but is not errored", async () => {
    mockPiston({ stdout: "8\n", stderr: "", code: 0 })
    const [r] = await runTestCases("x", [tc])
    expect(r).toMatchObject({ passed: false, errored: false })
  })

  it("a non-zero exit is errored", async () => {
    mockPiston({ stdout: "9\n", stderr: "", code: 1 })
    const [r] = await runTestCases("x", [tc])
    expect(r).toMatchObject({ passed: false, errored: true })
  })

  it("a C compile failure is errored", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            compile: { stdout: "", stderr: "error: expected ';'", code: 1 },
            run: { stdout: "", stderr: "", code: 0 },
          }),
      })
    )
    const [r] = await runTestCases("bad", [tc], "c")
    expect(r).toMatchObject({ testCaseId: 0, passed: false, errored: true })
  })

  it("a runner failure (Piston unreachable) is errored", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network error")))
    const [r] = await runTestCases("x", [tc])
    expect(r).toMatchObject({ passed: false, errored: true, error: "network error" })
  })
})

// The Unit Check adapter (#169): sends the harness, reads its report. The
// harness itself runs against real Python in unit-check.piston.test.ts.
describe("runUnitTestBlock", () => {
  it("sends the fixed harness, the nonce + codes on stdin, and reads the nonce-tagged report", async () => {
    const fetchMock = vi.fn(async (_url: string, init: { body: string }) => {
      const { nonce } = JSON.parse(JSON.parse(init.body).stdin)
      return {
        ok: true,
        json: async () => ({
          run: { stdout: `
${nonce} items 2

${nonce} loaded
${nonce} pass 1
${nonce} pass 2
${nonce} done
`, stderr: "", code: 0, signal: null },
        }),
      }
    })
    vi.stubGlobal("fetch", fetchMock)
    const report = await runUnitTestBlock("def add(a,b): return a+b", "assert add(1,2) == 3")
    expect(report).toEqual({ items: 2, passing: 2, failure: null, log: "" })
    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.files[0].content).not.toContain("assert add(1,2) == 3")
    expect(JSON.parse(body.stdin)).toMatchObject({ student: "def add(a,b): return a+b", tests: "assert add(1,2) == 3" })
  })

  it("a fresh nonce every run", async () => {
    const nonces: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: { body: string }) => {
        nonces.push(JSON.parse(JSON.parse(init.body).stdin).nonce)
        return { ok: true, json: async () => ({ run: { stdout: "", stderr: "", code: 0, signal: null } }) }
      })
    )
    await runUnitTestBlock("x", "assert x")
    await runUnitTestBlock("x", "assert x")
    expect(nonces[0]).not.toBe(nonces[1])
  })

  it("Piston unreachable → a runner failure, the reason in the staff log", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network error")))
    expect(await runUnitTestBlock("x = 1", "assert x == 1")).toEqual({
      items: 0,
      passing: 0,
      failure: { item: 0, kind: "runner" },
      log: "network error",
    })
  })
})

describe("runTestCases — language-aware execution", () => {
  it("runs C through the gcc runtime and compares stdout on a clean compile+run", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          compile: { stdout: "", stderr: "", code: 0 },
          run: { stdout: "7\n", stderr: "", code: 0 },
        }),
    })
    vi.stubGlobal("fetch", fetchMock)

    const [r] = await runTestCases(
      "int main(){...}",
      [{ id: 1, input: "3 4", expectedOutput: "7", isHidden: false }],
      "c"
    )

    expect(r.passed).toBe(true)
    expect(r.actualOutput).toBe("7")

    // The request to Piston carries the C runtime + a named .c source file.
    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.language).toBe("c")
    expect(body.version).toBe("10.2.0")
    expect(body.files[0].name).toBe("main.c")
  })

  it("runs C++ through the gcc package's c++ runtime with a .cpp source file", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          compile: { stdout: "", stderr: "", code: 0 },
          run: { stdout: "7\n", stderr: "", code: 0 },
        }),
    })
    vi.stubGlobal("fetch", fetchMock)

    const [r] = await runTestCases(
      "int main(){...}",
      [{ id: 1, input: "3 4", expectedOutput: "7", isHidden: false }],
      "cpp"
    )

    expect(r.passed).toBe(true)
    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.language).toBe("c++")
    expect(body.version).toBe("10.2.0")
    expect(body.files[0].name).toBe("main.cpp")
  })

  it("fails the case and surfaces the gcc compile error when C does not compile", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            compile: { stdout: "", stderr: "main.c.c:1:1: error: expected ';'", code: 1 },
            run: { stdout: "", stderr: "", code: 0 },
          }),
      })
    )

    const [r] = await runTestCases(
      "int main(){bad}",
      [{ id: 1, input: "", expectedOutput: "7", isHidden: false }],
      "c"
    )

    expect(r.passed).toBe(false)
    expect(r.error).toContain("error: expected ';'")
  })

  it("fails the case and surfaces the runtime stderr when C compiles but crashes", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            compile: { stdout: "", stderr: "", code: 0 },
            run: { stdout: "", stderr: "Segmentation fault (core dumped)", code: 139 },
          }),
      })
    )

    const [r] = await runTestCases(
      "int main(){int*p=0;*p=1;}",
      [{ id: 1, input: "", expectedOutput: "7", isHidden: false }],
      "c"
    )

    expect(r.passed).toBe(false)
    expect(r.error).toContain("Segmentation fault")
  })

  it("fails the case when C prints the right output but then crashes (non-zero exit)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            compile: { stdout: "", stderr: "", code: 0 },
            run: { stdout: "7\n", stderr: "", code: 139, signal: "SIGSEGV" },
          }),
      })
    )

    const [r] = await runTestCases(
      "int main(){printf(\"7\\n\");int*p=0;*p=1;}",
      [{ id: 1, input: "", expectedOutput: "7", isHidden: false }],
      "c"
    )

    expect(r.passed).toBe(false)
    expect(r.actualOutput).toBe("7")
    // No stderr from the crash — the student still needs to see why it failed.
    expect(r.error).toContain("SIGSEGV")
  })

  it("fails the case with an exit-code message when the program exits non-zero silently", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            compile: { stdout: "", stderr: "", code: 0 },
            run: { stdout: "7\n", stderr: "", code: 1, signal: null },
          }),
      })
    )

    const [r] = await runTestCases(
      "int main(){printf(\"7\\n\");return 1;}",
      [{ id: 1, input: "", expectedOutput: "7", isHidden: false }],
      "c"
    )

    expect(r.passed).toBe(false)
    expect(r.error).toContain("1")
  })

  it("compiles once and returns a single compile-error result for C (no recompile per case)", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          compile: { stdout: "", stderr: "boom: compile error", code: 1 },
          run: { stdout: "", stderr: "", code: 0 },
        }),
    })
    vi.stubGlobal("fetch", fetchMock)

    const results = await runTestCases(
      "int main(){bad}",
      [
        { id: 1, input: "a", expectedOutput: "1", isHidden: false },
        { id: 2, input: "b", expectedOutput: "2", isHidden: false },
        { id: 3, input: "c", expectedOutput: "3", isHidden: false },
      ],
      "c"
    )

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(results).toHaveLength(1)
    expect(results[0].passed).toBe(false)
    expect(results[0].error).toContain("boom: compile error")
  })

  it("the compile-error result carries no test-case output (the first case may be hidden, #71)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            compile: { stdout: "", stderr: "main.c.c:1: error", code: 1 },
            run: { stdout: "", stderr: "", code: 0 },
          }),
      })
    )
    const [r] = await runTestCases(
      "int main(){bad}",
      [{ id: 7, input: "HIDDEN-IN", expectedOutput: "HIDDEN-OUT", isHidden: true }],
      "c"
    )
    expect(r.testCaseId).toBe(0)
    expect(r.expectedOutput).toBe("")
    expect(r.actualOutput).toBe("")
    expect(r.error).toContain("error")
  })
})
