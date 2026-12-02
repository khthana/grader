import { describe, it, expect } from "vitest"
import { parseGradedQuizImport, type GradedQuizContent } from "./import"
import { verifyContent } from "./verify"
import { canOpenSitting } from "./verify-status"
import {
  VerifierRejectedError,
  VerifierUnavailableError,
  type QuizVerifier,
  type VerifierReply,
  type VerifierRequest,
  type VerifierRun,
} from "./verifier"
import w03 from "./fixtures/w03-quiz.json"

function w03Content(): GradedQuizContent {
  const parsed = parseGradedQuizImport(w03, { language: "cpp" })
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors))
  return parsed.quiz
}
const content = w03Content()
const a1 = content.sections[0].questions[0]
const expectedOf = (variantId: string) =>
  a1.type === "trace" ? a1.variants.find((v) => v.id === variantId)!.expected : ""

const TOOLCHAIN = { compiler: "g++ (Ubuntu 13.3.0) 13.3.0", valgrind: "valgrind-3.22.0", imageDigest: "ubuntu@sha256:abc" }
const ran = (stdout: string, over: Partial<VerifierRun> = {}): VerifierRun => ({
  exitCode: 0,
  stdout,
  stderr: "",
  timedOut: false,
  truncated: false,
  ...over,
})

/** A Verifier whose every step agrees: stdout = what `stdoutOf` says for the source. */
function reply(stdout: string, warnings: string[] = []): VerifierReply {
  return {
    toolchain: TOOLCHAIN,
    compile: { ok: true, stderr: warnings.join("\n"), warnings },
    runs: {
      run1: ran(stdout),
      run2: ran(stdout),
      o2: { compile: { ok: true, stderr: "" }, run: ran(stdout) },
      sanitize: { compile: { ok: true, stderr: "" }, run: ran(stdout) },
      valgrind: ran(stdout),
    },
  }
}

/** Answers like the real service would for the W03 file; `tweak` breaks one program. */
function fakeVerifier(tweak?: (req: VerifierRequest, r: VerifierReply) => VerifierReply) {
  const calls: VerifierRequest[] = []
  const verifier: QuizVerifier = {
    identity: async () => TOOLCHAIN,
    async verify(req) {
      calls.push(req)
      let r: VerifierReply
      if (req.check === "compile-error") {
        r = {
          toolchain: TOOLCHAIN,
          compile: { ok: false, stderr: "error: assignment of read-only member 'Ticket::id'", warnings: [] },
          runs: null,
        }
      } else if (req.check === "compile-ok") {
        r = { toolchain: TOOLCHAIN, compile: { ok: true, stderr: "", warnings: [] }, runs: null }
      } else {
        r = reply(req.source.includes('T d("d", -4)') ? expectedOf("v2") : expectedOf("v1"))
      }
      return tweak ? tweak(req, r) : r
    },
  }
  return { verifier, calls }
}

const NOW = new Date("2026-12-01T09:00:00Z")
const traceOnly = (tweak: (r: VerifierReply) => VerifierReply) =>
  fakeVerifier((req, r) => (req.check === "stdout" && req.source.includes('T e("e", -1)') ? tweak(r) : r))

describe("verifyContent — every program of a Version, judged per question and Variant (#141)", () => {
  it("passes W03: both A1 Variants, B1a compiles, B2 fails to compile with 'read-only member'", async () => {
    const { verifier, calls } = fakeVerifier()
    const report = await verifyContent(content, verifier, NOW)
    expect(report).toMatchObject({ status: "passed", message: null, toolchain: TOOLCHAIN, verifiedAt: NOW.toISOString() })
    expect(report.programs.map((p) => [p.questionId, p.variantId, p.check, p.ok])).toEqual([
      ["A1", "v1", "stdout", true],
      ["A1", "v2", "stdout", true],
      ["B1a", null, "compile-ok", true],
      ["B2", null, "compile-error", true],
    ])
    expect(calls.every((c) => c.flags === "-std=c++17 -Wall -Wextra -Wpedantic -g")).toBe(true)
  })

  it("reports a warning without failing", async () => {
    const { verifier } = traceOnly((r) => ({
      ...r,
      compile: { ...r.compile, warnings: ["main.cpp:5:5: warning: x [-Wreorder]"] },
    }))
    const report = await verifyContent(content, verifier, NOW)
    expect(report.status).toBe("passed")
    expect(report.programs[0].warnings).toEqual(["main.cpp:5:5: warning: x [-Wreorder]"])
  })

  it.each<[string, (r: VerifierReply) => VerifierReply, string]>([
    ["compile fails", (r) => ({ ...r, compile: { ok: false, stderr: "error: boom", warnings: [] }, runs: null }), "compile"],
    ["the two runs differ", (r) => ({ ...r, runs: { ...r.runs!, run2: ran("other\n") } }), "run"],
    ["a run exits non-zero", (r) => ({ ...r, runs: { ...r.runs!, run1: ran(r.runs!.run1.stdout, { exitCode: 1 }) } }), "run"],
    ["a run times out", (r) => ({ ...r, runs: { ...r.runs!, run1: ran("", { timedOut: true, exitCode: -9 }) } }), "run"],
    [
      "-O2 prints something else",
      (r) => ({ ...r, runs: { ...r.runs!, o2: { compile: { ok: true, stderr: "" }, run: ran("x\n") } } }),
      "o2",
    ],
    [
      "UBSan reports",
      (r) => ({
        ...r,
        runs: {
          ...r.runs!,
          sanitize: {
            compile: { ok: true, stderr: "" },
            run: ran(r.runs!.run1.stdout, { stderr: "main.cpp:5: runtime error: signed integer overflow" }),
          },
        },
      }),
      "sanitize",
    ],
    ["Valgrind finds an error", (r) => ({ ...r, runs: { ...r.runs!, valgrind: ran("", { exitCode: 99 }) } }), "valgrind"],
    [
      "the output isn't the expected one",
      (r) => {
        const out = "+a\n+b\n"
        return { ...r, runs: { run1: ran(out), run2: ran(out), o2: { compile: { ok: true, stderr: "" }, run: ran(out) }, sanitize: { compile: { ok: true, stderr: "" }, run: ran(out) }, valgrind: ran(out) } }
      },
      "expected",
    ],
  ])("fails when %s — at that step", async (_, tweak, step) => {
    const { verifier } = traceOnly(tweak)
    const report = await verifyContent(content, verifier, NOW)
    expect(report.status).toBe("failed")
    expect(report.programs[0]).toMatchObject({ questionId: "A1", variantId: "v1", ok: false, failedStep: step })
    expect(report.programs[0].message).not.toBe("")
    expect(report.programs[1].ok).toBe(true)
  })

  describe("steps the Verifier skipped after a plain failure (#178)", () => {
    const skipAfterRun1 = (r: VerifierReply): VerifierReply => ({
      ...r,
      runs: { run1: ran("", { timedOut: true, exitCode: -9 }), run2: null, o2: null, sanitize: null, valgrind: null },
    })

    it("a run that timed out fails at the run step; -O2, ASan/UBSan and Valgrind were not run", async () => {
      const report = await verifyContent(content, traceOnly(skipAfterRun1).verifier, NOW)
      expect(report.programs[0]).toMatchObject({
        ok: false,
        failedStep: "run",
        message: "รันเกินเวลา 5 วินาที",
        notRun: ["o2", "sanitize", "valgrind"],
      })
      // The other Variant and questions still verified.
      expect(report.programs.slice(1).every((p) => p.ok)).toBe(true)
    })

    it("a -O2 build that failed leaves ASan/UBSan and Valgrind not run", async () => {
      const { verifier } = traceOnly((r) => ({
        ...r,
        runs: {
          ...r.runs!,
          o2: { compile: { ok: true, stderr: "" }, run: ran("", { exitCode: -11 }) },
          sanitize: null,
          valgrind: null,
        },
      }))
      const first = (await verifyContent(content, verifier, NOW)).programs[0]
      expect(first).toMatchObject({ failedStep: "o2", notRun: ["sanitize", "valgrind"] })
    })

    it("a stdout program that doesn't compile ran nothing after it", async () => {
      const { verifier } = traceOnly((r) => ({ ...r, compile: { ok: false, stderr: "error: boom", warnings: [] }, runs: null }))
      const first = (await verifyContent(content, verifier, NOW)).programs[0]
      expect(first).toMatchObject({ failedStep: "compile", notRun: ["run", "o2", "sanitize", "valgrind"] })
    })

    it("a program that passes has nothing not run", async () => {
      const report = await verifyContent(content, fakeVerifier().verifier, NOW)
      expect(report.programs.every((p) => p.notRun!.length === 0)).toBe(true)
    })

    it("fails closed: a skipped step the judge reaches fails there", async () => {
      // The service skipped Valgrind though nothing before it plainly failed.
      const { verifier } = traceOnly((r) => ({ ...r, runs: { ...r.runs!, valgrind: null } }))
      const first = (await verifyContent(content, verifier, NOW)).programs[0]
      expect(first).toMatchObject({ ok: false, failedStep: "valgrind", message: "Verifier ไม่ได้รันขั้นนี้" })
    })
  })

  it("keeps the line diff against the expected output, normalized as grading is", async () => {
    const { verifier } = traceOnly((r) => {
      const out = `  ${expectedOf("v1").replace(/\n/g, "\r\n")}\r\n\r\nextra\n`
      const same = ran(out)
      return { ...r, runs: { run1: same, run2: same, o2: { compile: { ok: true, stderr: "" }, run: same }, sanitize: { compile: { ok: true, stderr: "" }, run: same }, valgrind: same } }
    })
    const first = (await verifyContent(content, verifier, NOW)).programs[0]
    expect(first.failedStep).toBe("expected")
    expect(first.diff!.filter((l) => l.status !== "match")).toEqual([{ text: "extra", status: "extra" }])
  })

  it("fails a compile-error claim that compiles, or whose error lacks the words", async () => {
    const compiles = fakeVerifier((req, r) =>
      req.check === "compile-error" ? { ...r, compile: { ok: true, stderr: "", warnings: [] } } : r
    )
    const b2 = (await verifyContent(content, compiles.verifier, NOW)).programs.find((p) => p.questionId === "B2")!
    expect(b2).toMatchObject({ ok: false, failedStep: "compile" })

    const otherError = fakeVerifier((req, r) =>
      req.check === "compile-error" ? { ...r, compile: { ok: false, stderr: "error: something else", warnings: [] } } : r
    )
    const report = await verifyContent(content, otherError.verifier, NOW)
    expect(report.status).toBe("failed")
    expect(report.programs.find((p) => p.questionId === "B2")).toMatchObject({ ok: false, failedStep: "compile" })
  })

  it("is pending, not failed, when the Verifier can't be reached", async () => {
    const down: QuizVerifier = {
      identity: async () => {
        throw new VerifierUnavailableError("ECONNREFUSED")
      },
      async verify() {
        throw new VerifierUnavailableError("ECONNREFUSED")
      },
    }
    const report = await verifyContent(content, down, NOW)
    expect(report).toMatchObject({ status: "pending", programs: [] })
    expect(report.message).toContain("ติดต่อ Verifier ไม่ได้")
  })

  it("is failed, not pending, when the Verifier refuses a program (the file's fault)", async () => {
    const refuses: QuizVerifier = {
      identity: async () => TOOLCHAIN,
      async verify() {
        throw new VerifierRejectedError("source must be a non-empty string")
      },
    }
    const report = await verifyContent(content, refuses, NOW)
    expect(report).toMatchObject({ status: "failed", programs: [] })
    expect(report.message).toContain("Verifier ไม่รับโปรแกรมนี้")
  })

  it("needs nothing when the file has no program", async () => {
    const { verifier, calls } = fakeVerifier()
    const noCode: GradedQuizContent = {
      ...content,
      needsVerify: false,
      sections: [{ ...content.sections[2] }],
    }
    const report = await verifyContent(noCode, verifier, NOW)
    expect(report).toMatchObject({ status: "not-needed", programs: [], toolchain: null })
    expect(calls).toHaveLength(0)
  })
})

describe("canOpenSitting — a Sitting Window opens only on a verified Version", () => {
  it.each([
    ["passed", true],
    ["not-needed", true],
    ["pending", false],
    ["failed", false],
  ] as const)("%s → %s", (status, ok) => {
    expect(canOpenSitting(status)).toBe(ok)
  })
})
