// The Verifier against the real course toolchain (#141) — needs Docker and the
// image (`docker compose build verifier`, or VERIFIER_IMAGE=<tag>). Not part of
// `npm test`; run `npm run test:verifier`. Each program runs in a fresh
// container with no network, through the service's own `--cli` mode.
import { describe, it, expect } from "vitest"
import { spawn } from "node:child_process"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { parseGradedQuizImport } from "@/lib/graded-quizzes/import"
import { judgeProgram, verifyContent } from "@/lib/graded-quizzes/verify"
import {
  VERIFIER_TOOLCHAIN,
  type QuizVerifier,
  type VerifierReply,
  type VerifierRequest,
} from "@/lib/graded-quizzes/verifier"
import w03 from "@/lib/graded-quizzes/fixtures/w03-quiz.json"

const IMAGE = process.env.VERIFIER_IMAGE ?? "grader-verifier"
const FLAGS = "-std=c++17 -Wall -Wextra -Wpedantic -g"

const cliVerifier: QuizVerifier = {
  verify(request: VerifierRequest) {
    return new Promise<VerifierReply>((resolve, reject) => {
      const p = spawn("docker", [
        "run", "--rm", "-i", "--network", "none", "--memory", "1536m",
        // Compose's security options: root inside, only the caps to drop each process to its uid.
        "--cap-drop", "ALL",
        ...["SETUID", "SETGID", "CHOWN", "DAC_OVERRIDE", "FOWNER", "KILL"].flatMap((c) => ["--cap-add", c]),
        "--security-opt", "no-new-privileges:true",
        IMAGE, "python3", "/srv/server.py", "--cli",
      ])
      let out = ""
      let err = ""
      p.stdout.on("data", (d) => (out += d))
      p.stderr.on("data", (d) => (err += d))
      p.on("error", reject)
      p.on("close", (code) => {
        if (code !== 0) reject(new Error(`docker exited ${code}: ${err}`))
        else resolve(JSON.parse(out) as VerifierReply)
      })
      p.stdin.end(JSON.stringify(request))
    })
  },
}

const source = (name: string) =>
  readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)), "utf-8")
const verify = (file: string, check: VerifierRequest["check"]) =>
  cliVerifier.verify({ source: source(file), flags: FLAGS, stdin: "", check })

describe("Verifier — the course toolchain (#141)", () => {
  it("is g++ 13.3 and Valgrind 3.22, as VERIFIER_TOOLCHAIN says (no drift)", async () => {
    const reply = await verify("qa2.cpp", "compile-ok")
    expect(reply.toolchain.compiler).toContain(VERIFIER_TOOLCHAIN.gcc)
    expect(reply.toolchain.valgrind).toContain(VERIFIER_TOOLCHAIN.valgrind)
    expect(reply.toolchain.imageDigest).toMatch(/@sha256:.* g\+\+-13=13\.3\.0/)
  })

  it("passes qa1 — both Variants of W03 A1", async () => {
    const parsed = parseGradedQuizImport(w03, { language: "cpp" })
    if (!parsed.ok) throw new Error("W3 fixture does not parse")
    const report = await verifyContent(parsed.quiz, cliVerifier)
    const a1 = report.programs.filter((p) => p.questionId === "A1")
    expect(a1.map((p) => [p.variantId, p.ok, p.failedStep])).toEqual([
      ["v1", true, null],
      ["v2", true, null],
    ])
    expect(report.status).toBe("passed")
  })

  it("passes qa2 with a -Wreorder warning", async () => {
    const reply = await verify("qa2.cpp", "stdout")
    const j = judgeProgram(reply, { check: "stdout", expected: "+x\n-x\n+x\n-x\n+f\n+s\nbox\n~box\n-s\n-f\n" })
    expect(j).toMatchObject({ ok: true, failedStep: null })
    expect(j.warnings.join("\n")).toContain("-Wreorder")
  })

  it("fails qb1 — undefined behaviour shows at run twice, -O2, the sanitizers or Valgrind", async () => {
    const reply = await verify("qb1.cpp", "stdout")
    const j = judgeProgram(reply, { check: "stdout", expected: "" })
    expect(j.ok).toBe(false)
    expect(["run", "o2", "sanitize", "valgrind"]).toContain(j.failedStep)
  })

  it("runs a program with no network — an Internet socket is refused", async () => {
    const reply = await cliVerifier.verify({
      source: `#include <sys/socket.h>
#include <cstdio>
int main() { std::puts(socket(AF_INET, SOCK_STREAM, 0) < 0 && socket(AF_INET6, SOCK_STREAM, 0) < 0 ? "blocked" : "open"); }
`,
      flags: FLAGS,
      stdin: "",
      check: "stdout",
    })
    expect(reply.runs?.run1.stdout.trim()).toBe("blocked")
  })

  it("stops a run at 5 s and its output at 64 KB", async () => {
    const forever = await cliVerifier.verify({
      source: "int main() { for (;;) {} }\n",
      flags: "-std=c++17",
      stdin: "",
      check: "stdout",
    })
    expect(forever.runs?.run1).toMatchObject({ timedOut: true })
    expect(judgeProgram(forever, { check: "stdout", expected: "" })).toMatchObject({ ok: false, failedStep: "run" })

    const flood = await cliVerifier.verify({
      source: "#include <cstdio>\nint main() { for (int i = 0; i < 100000; ++i) std::puts(\"0123456789\"); }\n",
      flags: "-std=c++17",
      stdin: "",
      check: "stdout",
    })
    expect(flood.runs?.run1.truncated).toBe(true)
    expect(flood.runs?.run1.stdout.length).toBeLessThanOrEqual(64 * 1024)
  })

  it("refuses a flag that reaches the linker or names a path — a failed compile", async () => {
    for (const flags of ["-Wl,-T,x", "-I/etc", "-o/tmp/x", "-fplugin=x.so", "-specs=x"]) {
      const reply = await cliVerifier.verify({ source: "int main() {}\n", flags, stdin: "", check: "compile-ok" })
      expect(reply.compile.ok, flags).toBe(false)
      expect(reply.compile.stderr, flags).toContain("ไม่อนุญาต")
    }
  })

  it("passes qb2 as compile: error with 'read-only member'", async () => {
    const reply = await verify("qb2.cpp", "compile-error")
    expect(judgeProgram(reply, { check: "compile-error", errorContains: "read-only member" })).toMatchObject({ ok: true })
  })
})
