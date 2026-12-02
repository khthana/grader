// The Runner — `POST /run` of the Verifier service (ADR 0016, #158) — against
// the real image, over HTTP, run with the Compose security options. Needs
// Docker and the image (`docker compose build verifier`, or VERIFIER_IMAGE=<tag>).
// Not part of `npm test`; run `npm run test:verifier`. R1–R10 are the
// acceptance tests of requirement/SPEC_Lab_Grader.md §10.1; R15 starts a second
// container with less memory; R16 looks for leftover processes as root; closing a
// slot (#185) runs a container with the server's test-only settings.
import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { SANDBOX_CAPS, SANDBOX_FLAGS, SANDBOX_TMPFS } from "./sandbox-flags"
import { parseGradedQuizImport } from "@/lib/graded-quizzes/import"
import { judgeProgram, verifyContent } from "@/lib/graded-quizzes/verify"
import type { QuizVerifier, VerifierReply, VerifierRequest } from "@/lib/graded-quizzes/verifier"
import w03 from "@/lib/graded-quizzes/fixtures/w03-quiz.json"

const IMAGE = process.env.VERIFIER_IMAGE ?? "grader-verifier"
const TOKEN = "test-runner-token"
const CONCURRENCY = 2
const QUEUE_MAX = 2

let container = ""
let base = ""

const docker = (...args: string[]) => execFileSync("docker", args, { encoding: "utf-8" }).trim()

/** Start the image with these sandbox flags; resolves once `/health` answers. */
async function startRunner(flags: string[]): Promise<{ container: string; base: string }> {
  const id = docker(
    "run", "-d", "--rm",
    "-p", "127.0.0.1::8080",
    ...flags,
    "-e", `RUNNER_TOKEN=${TOKEN}`,
    "-e", `RUNNER_CONCURRENCY=${CONCURRENCY}`,
    "-e", `RUNNER_QUEUE_MAX=${QUEUE_MAX}`,
    IMAGE,
  )
  try {
    const port = docker("port", id, "8080/tcp").split("\n")[0].split(":").pop()
    const url = `http://127.0.0.1:${port}`
    for (let i = 0; i < 100; i++) {
      try {
        if ((await fetch(`${url}/health`)).ok) return { container: id, base: url }
      } catch {
        // not listening yet
      }
      await new Promise((r) => setTimeout(r, 200))
    }
    throw new Error("the Runner did not start")
  } catch (e) {
    docker("rm", "-f", id)
    throw e
  }
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** A Python script printing `expr(p)` for the server's process (PID 1 is tini). */
const forServer = (expr: string) =>
  [
    "import os",
    "for p in filter(str.isdigit, os.listdir('/proc')):",
    "    try:",
    "        if open(f'/proc/{p}/cmdline', 'rb').read() == b'python3\\x00/srv/server.py\\x00':",
    `            print(${expr})`,
    "    except OSError:",
    "        pass",
  ].join("\n")

beforeAll(async () => {
  ;({ container, base } = await startRunner(SANDBOX_FLAGS))
})

afterAll(() => {
  if (container) docker("rm", "-f", container)
})

interface Step {
  id: string
  argv: string[]
  stdin?: string
  timeout_s: number
  write?: boolean
  memory_mb?: number
}
interface StepResult {
  id: string
  exit: number | null
  stdout: string
  stderr: string
  truncated: boolean
  duration_ms: number
  killed: null | "timeout" | "memory" | "output"
  skipped?: boolean
}
interface RunReply {
  identity: { compiler: string; valgrind: string; imageDigest: string }
  steps: StepResult[]
}

const b64 = (s: string) => Buffer.from(s, "utf-8").toString("base64")

function post(body: unknown, token: string | null = TOKEN, url = base) {
  return fetch(`${url}/run`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  })
}

async function run(files: Record<string, string>, steps: Step[], extra: Record<string, unknown> = {}, url = base) {
  const res = await post(
    {
      files: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, b64(v)])),
      steps,
      output_max_kb: 64,
      ...extra,
    },
    TOKEN,
    url,
  )
  expect(res.status, await res.clone().text()).toBe(200)
  return (await res.json()) as RunReply
}

const build = (src = "main.cpp", out = ".grader/prog", flags = "-std=c++17 -Wall"): Step => ({
  id: "build",
  argv: ["bash", "-c", `g++ ${flags} ${src} -o ${out}`],
  timeout_s: 60,
  write: true,
})
const exec = (id: string, stdin = "", timeout_s = 5, extra: Partial<Step> = {}): Step => ({
  id,
  argv: [".grader/prog"],
  stdin,
  timeout_s,
  ...extra,
})
/** Build one C++ program and run it once. */
const program = (source: string, step: Partial<Step> = {}) =>
  run({ "main.cpp": source }, [build(), { ...exec("run"), ...step }]).then((r) => r.steps[1])

describe("Runner /run — the basics", () => {
  it("compiles, runs with stdin, and reports the Runner Identity", async () => {
    const reply = await run(
      {
        "main.cpp": `#include <iostream>
#include <string>
int main() { std::string id, name; std::cout << "ID: "; std::getline(std::cin, id);
  std::cout << "Name: "; std::getline(std::cin, name); std::cout << id << " " << name << "\\n"; std::cerr << "note\\n"; }
`,
      },
      [build(), exec("io:T1", "65010001\nSomchai Jaidee\n")],
    )
    expect(reply.identity.compiler).toContain("13.3")
    expect(reply.identity.valgrind).toContain("3.22")
    expect(reply.steps.map((s) => [s.id, s.exit, s.killed])).toEqual([
      ["build", 0, null],
      ["io:T1", 0, null],
    ])
    expect(reply.steps[1].stdout).toBe("ID: Name: 65010001 Somchai Jaidee\n")
    expect(reply.steps[1].stderr).toBe("note\n")
    expect(reply.steps[1].duration_ms).toBeGreaterThanOrEqual(0)
  })

  it("accepts relative paths in folders (src/User.h)", async () => {
    const reply = await run(
      { "src/User.h": "inline int answer() { return 42; }\n", "main.cpp": '#include "src/User.h"\n#include <cstdio>\nint main() { std::printf("%d\\n", answer()); }\n' },
      [build(), exec("run")],
    )
    expect(reply.steps[1].stdout).toBe("42\n")
  })

  it("skips the rest after a failed step with stop_on_fail", async () => {
    const reply = await run({ "main.cpp": "int main() { return 0 }\n" }, [build(), exec("run")], { stop_on_fail: true })
    expect(reply.steps[0].exit).not.toBe(0)
    expect(reply.steps[0].stderr).toContain("error")
    expect(reply.steps[1]).toMatchObject({ id: "run", skipped: true, exit: null })
  })

  it("runs every step without stop_on_fail", async () => {
    const reply = await run({ "main.cpp": "int main() { return 3; }\n" }, [build(), exec("a"), exec("b")])
    expect(reply.steps.map((s) => s.exit)).toEqual([0, 3, 3])
  })

  it("GET /health reports the Runner Identity and the jobs running and waiting", async () => {
    const health = await (await fetch(`${base}/health`)).json()
    // The same as the Students' Dev Container (oop-cpp-examples/.devcontainer: ubuntu:24.04 + g++ valgrind).
    expect(health.toolchain.compiler).toContain("13.3.0")
    expect(health.toolchain.valgrind).toContain("3.22.0")
    expect(health.toolchain.imageDigest).toContain("g++-13=13.3.0-6ubuntu2~24.04.1")
    expect(health.runner).toMatchObject({ running: expect.any(Number), queued: expect.any(Number), concurrency: CONCURRENCY })
  })
})

describe("Runner /run — acceptance R1–R10", () => {
  it("R1: an endless loop is killed as a timeout, and other jobs don't wait for it", async () => {
    const started = Date.now()
    const [loop, quick] = await Promise.all([
      program("int main() { for (;;) {} }\n", { timeout_s: 3 }),
      program("int main() { return 0; }\n"),
    ])
    expect(loop).toMatchObject({ killed: "timeout", exit: 137 })
    expect(quick).toMatchObject({ killed: null, exit: 0 })
    expect(Date.now() - started).toBeLessThan(30_000)
  })

  it("R2: a fork bomb is held by the process limit and the timeout; the next job still runs", async () => {
    const bomb = await program("#include <unistd.h>\nint main() { for (;;) fork(); }\n", { timeout_s: 3 })
    expect(bomb.killed).toBe("timeout")
    expect(await program("int main() { return 0; }\n")).toMatchObject({ exit: 0, killed: null })
    // Its orphans are reaped (tini is PID 1), so every slot can still fork its share.
    for (let i = 0; i < CONCURRENCY * 2; i++) {
      const forks = await run({}, [
        { id: "forks", argv: ["bash", "-c", "for i in $(seq 40); do sleep 1 & done; wait; echo ok"], timeout_s: 10 },
      ])
      expect(forks.steps[0].stdout.trim()).toBe("ok")
    }
  })

  it("R3: allocating without end is killed for memory", async () => {
    const hog = await program(
      `#include <cstdlib>
#include <cstring>
int main() { for (;;) { char* p = static_cast<char*>(std::malloc(16 << 20)); if (!p) continue; std::memset(p, 1, 16 << 20); } }
`,
      { timeout_s: 20 },
    )
    expect(hog.killed).toBe("memory")
  })

  it("R4: endless output is killed and cut at output_max_kb", async () => {
    const flood = await program('#include <cstdio>\nint main() { for (;;) std::puts("0123456789abcdef"); }\n', { timeout_s: 10 })
    expect(flood).toMatchObject({ killed: "output", truncated: true })
    expect(flood.stdout.length).toBeLessThanOrEqual(64 * 1024)
  })

  it("R5: no TCP, UDP or IPv6 — not even to another service on the Runner's network", async () => {
    // Like verifier-net: another service the Runner container (as root) can reach.
    const net = `runner-test-${Date.now()}`
    docker("network", "create", "--internal", net)
    const other = docker("run", "-d", "--rm", "--network", net, IMAGE, "python3", "-m", "http.server", "9000")
    try {
      docker("network", "connect", net, container)
      const ip = docker("inspect", "-f", "{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}", other)
      const reach = `import urllib.request,time
for _ in range(50):
    try: print(urllib.request.urlopen("http://${ip}:9000/", timeout=2).status); break
    except Exception: time.sleep(0.2)`
      expect(docker("exec", container, "python3", "-c", reach)).toBe("200")

      const reply = await run(
        {
          "main.cpp": `#include <arpa/inet.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <cstdio>
static const char* tcp(int family) {
  int s = socket(family, SOCK_STREAM, 0);
  if (s < 0) return "blocked";
  sockaddr_in a{}; a.sin_family = AF_INET; a.sin_port = htons(9000); inet_pton(AF_INET, "${ip}", &a.sin_addr);
  return connect(s, reinterpret_cast<sockaddr*>(&a), sizeof a) == 0 ? "connected" : "failed";
}
static const char* udp(int family) {
  int s = socket(family, SOCK_DGRAM, 0);
  if (s < 0) return "blocked";
  sockaddr_in a{}; a.sin_family = AF_INET; a.sin_port = htons(9000); inet_pton(AF_INET, "${ip}", &a.sin_addr);
  return sendto(s, "x", 1, 0, reinterpret_cast<sockaddr*>(&a), sizeof a) == 1 ? "sent" : "failed";
}
int main() {
  std::puts(tcp(AF_INET)); std::puts(udp(AF_INET)); std::puts(tcp(AF_INET6)); std::puts(udp(AF_INET6));
}
`,
        },
        [
          build(),
          exec("net"),
          // Not only a compiled program: a tool the image ships.
          { id: "bash-tcp", argv: ["bash", "-c", `echo hi > /dev/tcp/${ip}/9000 && echo connected`], timeout_s: 5 },
          { id: "python-tcp", argv: ["python3", "-c", `import urllib.request; urllib.request.urlopen("http://${ip}:9000/", timeout=2); print("connected")`], timeout_s: 5 },
        ],
      )
      expect(reply.steps[1].stdout.split("\n").filter(Boolean)).toEqual(["blocked", "blocked", "blocked", "blocked"])
      expect(reply.steps[2].stdout).not.toContain("connected")
      expect(reply.steps[2].exit).not.toBe(0)
      expect(reply.steps[3].stdout).not.toContain("connected")
      expect(reply.steps[3].exit).not.toBe(0)
    } finally {
      try {
        docker("network", "disconnect", net, container)
      } catch {
        // already gone
      }
      docker("rm", "-f", other)
      docker("network", "rm", net)
    }
  })

  it("R6: a program step can't overwrite the build or leave files; the next step gets the original", async () => {
    const reply = await run(
      {
        "main.cpp": `#include <cstdio>
int main(int argc, char**) {
  if (argc > 1) { std::puts("original"); return 0; }
  std::puts(std::fopen(".grader/prog", "w") ? "overwrote" : "build-protected");
  std::puts(std::fopen("left.txt", "w") ? "left-a-file" : "job-protected");
  std::puts(std::fopen("/tmp/scratch.txt", "w") ? "tmp-ok" : "tmp-denied");
}
`,
      },
      [build(), exec("tamper"), { id: "after", argv: [".grader/prog", "again"], timeout_s: 5 }, { id: "ls", argv: ["ls", "-a"], timeout_s: 5 }],
    )
    expect(reply.steps[1].stdout.split("\n").filter(Boolean)).toEqual(["build-protected", "job-protected", "tmp-ok"])
    expect(reply.steps[2].stdout).toBe("original\n")
    expect(reply.steps[3].stdout).not.toContain("left.txt")
  })

  it("R6: nothing a job left in the shared folders or SysV IPC is there for the next job", async () => {
    const leave = await run(
      {
        "main.cpp": `#include <cstdio>
#include <initializer_list>
#include <sys/ipc.h>
#include <sys/shm.h>
int main() {
  for (const char* p : {"/tmp/left-marker", "/var/tmp/left-marker", "/dev/shm/left-marker", "/run/lock/left-marker"})
    if (FILE* f = std::fopen(p, "w")) { std::fputs("x", f); std::fclose(f); }
  std::printf("%d\\n", shmget(IPC_PRIVATE, 4096, IPC_CREAT | 0600) >= 0);
}
`,
      },
      [build(), exec("leave")],
    )
    expect(leave.steps[1].stdout).toBe("1\n")
    const look = await run({}, [
      { id: "files", argv: ["bash", "-c", "ls -a /tmp /var/tmp /dev/shm /run/lock /dev/mqueue"], timeout_s: 5 },
      { id: "ipc", argv: ["cat", "/proc/sysvipc/shm"], timeout_s: 5 },
    ])
    expect(look.steps[0].stdout).not.toContain("left-marker")
    expect(look.steps[1].stdout.trim().split("\n")).toHaveLength(1) // the header only
  })

  it("/verify: a program can't make the root server follow a symlink it planted", async () => {
    // It runs in a folder it owns; the server must never open a name in it.
    const res = await fetch(`${base}/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({
        source: `#include <initializer_list>
#include <unistd.h>
int main() { for (const char* n : {"out.txt", "err.txt", "o", "e"}) { unlink(n); symlink("/proc/1/environ", n); } }
`,
        flags: "-std=c++17",
        check: "stdout",
      }),
    })
    const text = await res.text()
    expect(res.status).toBe(200)
    expect(text).not.toContain(TOKEN)
  })

  it("R6: another job's folder can't be listed", async () => {
    const reply = await run({ "main.cpp": "int main() {}\n" }, [{ id: "peek", argv: ["ls", "/var/runner/jobs"], timeout_s: 5 }])
    expect(reply.steps[0].exit).not.toBe(0)
    expect(reply.steps[0].stderr).toContain("Permission denied")
  })

  it("R7: refuses an absolute path, '..', .grader/ and a name over 200 characters", async () => {
    for (const name of ["/etc/x", "../x", "a/../../x", ".grader/x", "x".repeat(201), ""]) {
      const res = await post({ files: { [name]: b64("x") }, steps: [], output_max_kb: 64 })
      expect(res.status, name).toBe(400)
    }
  })

  it("R7: refuses files over the size limit", async () => {
    const big = "x".repeat(6 * 1024 * 1024)
    const res = await post({ files: { "big.txt": b64(big) }, steps: [], output_max_kb: 64 })
    expect([400, 413]).toContain(res.status)
  })

  it("R9: a missing or wrong token is 401", async () => {
    const body = { files: {}, steps: [], output_max_kb: 64 }
    expect((await post(body, null)).status).toBe(401)
    expect((await post(body, "wrong")).status).toBe(401)
  })

  it("R10: jobs over the concurrency wait in the queue; past the queue they get 429 + Retry-After", async () => {
    const sleeper = () =>
      post({ files: {}, steps: [{ id: "sleep", argv: ["sleep", "3"], timeout_s: 10 }], output_max_kb: 64 })
    const fits = await Promise.all(Array.from({ length: CONCURRENCY + QUEUE_MAX }, sleeper))
    expect(fits.map((r) => r.status)).toEqual(Array(CONCURRENCY + QUEUE_MAX).fill(200))

    const over = await Promise.all(Array.from({ length: CONCURRENCY + QUEUE_MAX + 2 }, sleeper))
    const refused = over.filter((r) => r.status === 429)
    expect(refused.length).toBeGreaterThan(0)
    expect(refused[0].headers.get("retry-after")).toMatch(/^\d+$/)
    expect(over.filter((r) => r.status === 200).length).toBeGreaterThanOrEqual(CONCURRENCY)
  })
})

describe("Runner — one line shared with /verify (spec 3.5)", () => {
  const sleeper = (seconds: number, priority?: string) =>
    post({
      files: {},
      steps: [{ id: "sleep", argv: ["sleep", String(seconds)], timeout_s: 10 }],
      output_max_kb: 64,
      ...(priority ? { priority } : {}),
    })
  const COMPILE_OK = { source: "int main() {}\n", flags: "-std=c++17", check: "compile-ok" }

  it("/verify needs the same Bearer token", async () => {
    const body = JSON.stringify(COMPILE_OK)
    const bare = await fetch(`${base}/verify`, { method: "POST", headers: { "Content-Type": "application/json" }, body })
    expect(bare.status).toBe(401)
    const wrong = await fetch(`${base}/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer wrong" },
      body,
    })
    expect(wrong.status).toBe(401)
  })

  it("refuses an unknown priority", async () => {
    expect((await sleeper(0, "urgent")).status).toBe(400)
    const res = await post({ files: {}, steps: [], output_max_kb: 64, priority: ["verify"] })
    expect(res.status).toBe(400)
  })

  it("a waiting job goes verify, then lab, then regrade — whatever order they came in", async () => {
    const done: string[] = []
    const track = (name: string, p: Promise<Response>) => p.then((r) => (r.ok ? done.push(name) : done.push(`${name}:${r.status}`)))
    // Fill every slot, then queue regrade, lab and verify in that order.
    const busy = Array.from({ length: CONCURRENCY }, () => sleeper(2))
    await pause(500)
    const regrade = track("regrade", sleeper(1, "regrade"))
    await pause(200)
    const lab = track("lab", sleeper(1, "lab"))
    await pause(200)
    // The queue is full (QUEUE_MAX), but an instructor's check still waits its turn.
    const verify = track("verify", sleeper(0, "verify"))
    await Promise.all([...busy, regrade, lab, verify])
    expect(done).toEqual(["verify", "lab", "regrade"])
  })

  it("/verify takes a Runner slot: it waits while every slot is busy", async () => {
    const busy = Array.from({ length: CONCURRENCY }, () => sleeper(3))
    await pause(500)
    const started = Date.now()
    const res = await fetch(`${base}/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify(COMPILE_OK),
    })
    expect(res.status).toBe(200)
    expect(Date.now() - started).toBeGreaterThanOrEqual(2000)
    await Promise.all(busy)
  })
})

// Here, not in verifier.test.ts: these time /verify on a running server (a fresh
// --cli container's start-up would swamp "timeout + 2 s") and test 6 is about the
// slots /verify shares with /run.
describe("/verify fail-fast (#178, change doc tests 4 and 6)", () => {
  const FLAGS = "-std=c++17 -Wall -Wextra -Wpedantic -g"
  const httpVerify = async (request: VerifierRequest): Promise<VerifierReply> => {
    const res = await fetch(`${base}/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify(request),
    })
    expect(res.status, await res.clone().text()).toBe(200)
    return (await res.json()) as VerifierReply
  }
  const verifyStdout = (source: string) => httpVerify({ source, flags: FLAGS, stdin: "", check: "stdout" })
  const FOREVER = "int main() { for (;;) {} }\n"
  const skippedAfterRun1 = { run2: null, o2: null, sanitize: null, valgrind: null }

  it("test 4: a program that never ends fails at the run step within timeout + 2 s, -O2 / ASan / Valgrind not run", async () => {
    const started = Date.now()
    const reply = await verifyStdout(FOREVER)
    expect(Date.now() - started).toBeLessThanOrEqual(7000)
    expect(reply.runs).toMatchObject({ run1: { timedOut: true }, ...skippedAfterRun1 })
    expect(judgeProgram(reply, { check: "stdout", expected: "" })).toMatchObject({
      ok: false,
      failedStep: "run",
      message: "รันเกินเวลา 5 วินาที",
      notRun: ["o2", "sanitize", "valgrind"],
    })
  })

  it.each([
    ["exits non-zero", "int main() { return 3; }\n", { exitCode: 3 }],
    ["prints past 64 KB", '#include <cstdio>\nint main() { for (;;) std::puts("0123456789"); }\n', { truncated: true }],
  ])("stops after run 1 when it %s", async (_, source, run1) => {
    const reply = await verifyStdout(source)
    expect(reply.runs).toMatchObject({ run1, ...skippedAfterRun1 })
    expect(reply.runs!.run1.exitCode).not.toBe(0)
  })

  it("stops after run 1 when it runs out of memory — ended by a signal, not a clean exit", async () => {
    const reply = await verifyStdout("#include <vector>\nint main() { std::vector<std::vector<char>> v; for (;;) v.emplace_back(64 << 20, 'x'); }\n")
    expect(reply.runs).toMatchObject(skippedAfterRun1)
    expect(reply.runs!.run1.exitCode).toBeLessThan(0)
  })

  it("a stdout program that doesn't compile runs nothing", async () => {
    const reply = await verifyStdout("int main() { int x = ; }\n")
    expect(reply.runs).toBeNull()
    expect(judgeProgram(reply, { check: "stdout", expected: "" })).toMatchObject({
      failedStep: "compile",
      notRun: ["run", "o2", "sanitize", "valgrind"],
    })
  })

  it("a -O2 build that fails leaves ASan/UBSan and Valgrind not run", async () => {
    // Exits 4 only when optimised: the plain runs pass, -O2 plainly fails.
    const source = '#include <cstdio>\nint main() {\n#ifdef __OPTIMIZE__\n  return 4;\n#endif\n  std::puts("ok");\n}\n'
    const reply = await verifyStdout(source)
    expect(reply.runs).toMatchObject({
      run1: { exitCode: 0 },
      run2: { exitCode: 0 },
      o2: { run: { exitCode: 4 } },
      sanitize: null,
      valgrind: null,
    })
  })

  it("output that differs between runs still runs every step — the app judges it; a UBSan report ends with exit ≠ 0 and stops there", async () => {
    const differs = await verifyStdout(
      '#include <chrono>\n#include <cstdio>\nint main() { std::printf("%lld\\n", (long long)std::chrono::steady_clock::now().time_since_epoch().count()); }\n'
    )
    expect(Object.values(differs.runs!).every((r) => r !== null)).toBe(true)
    expect(judgeProgram(differs, { check: "stdout", expected: "" })).toMatchObject({ failedStep: "run", notRun: [] })

    const ub = await verifyStdout(
      '#include <climits>\n#include <cstdio>\nint main(int argc, char**) { volatile int x = INT_MAX; x = x + argc; std::printf("%d\\n", x > 0); }\n'
    )
    // -fno-sanitize-recover=all: the report ends the program non-zero, so Valgrind is skipped.
    expect(ub.runs!.sanitize!.run!.stderr).toContain("runtime error:")
    expect(ub.runs!.valgrind).toBeNull()
    expect(judgeProgram(ub, { check: "stdout", expected: "0" })).toMatchObject({ failedStep: "sanitize", notRun: ["valgrind"] })
  })

  it("a compile-error check isn't cut short by its expected compile failure", async () => {
    const reply = await httpVerify({ source: "int main() { int x = ; }\n", flags: FLAGS, stdin: "", check: "compile-error" })
    expect(reply.compile.ok).toBe(false)
    expect(judgeProgram(reply, { check: "compile-error", errorContains: "expected" })).toMatchObject({ ok: true, notRun: [] })
  })

  it("test 6: three never-ending + three normal Variants verify in ~20 s, all three reported, and a /run job gets a slot meanwhile", async () => {
    const quiz = structuredClone(w03) as unknown as { sections: { questions: unknown[] }[] }
    const a1 = quiz.sections[0].questions[0] as { variants: { id: string; code: string; expected: string }[] }
    const normal = a1.variants[0]
    a1.variants = [
      ...[1, 2, 3].map((i) => ({ ...normal, id: `loop${i}`, code: `int main() { for (int i${i} = 0;;) {} }\n` })),
      ...[1, 2, 3].map((i) => ({ ...normal, id: `ok${i}` })),
    ]
    quiz.sections = [{ ...quiz.sections[0], questions: [quiz.sections[0].questions[0]] }]
    const parsed = parseGradedQuizImport(quiz, { language: "cpp" })
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors))
    const verifier: QuizVerifier = { verify: httpVerify, identity: () => Promise.reject(new Error("not asked")) }

    const started = Date.now()
    let verifyDone = 0
    const verifying = verifyContent(parsed.quiz, verifier).then((r) => ((verifyDone = Date.now()), r))
    await new Promise((r) => setTimeout(r, 1000))
    const labSent = Date.now()
    const lab = await run({}, [{ id: "echo", argv: ["echo", "lab"], timeout_s: 5 }], { priority: "lab" })
    const labDone = Date.now()
    const report = await verifying

    expect(lab.steps[0].stdout).toBe("lab\n")
    expect(labDone - labSent).toBeLessThanOrEqual(7500)
    expect(labDone).toBeLessThan(verifyDone)
    expect(verifyDone - started).toBeLessThanOrEqual(22_000)
    expect(report.status).toBe("failed")
    const failed = report.programs.filter((p) => !p.ok)
    expect(failed.map((p) => p.variantId)).toEqual(["loop1", "loop2", "loop3"])
    expect(failed.every((p) => p.failedStep === "run" && p.notRun!.join() === "o2,sanitize,valgrind")).toBe(true)
    expect(report.programs.filter((p) => p.ok).map((p) => p.variantId)).toEqual(["ok1", "ok2", "ok3"])
  }, 40_000)
})

describe("Runner /run — the course's sanitizers and Valgrind", () => {
  it("ASan reports an overflow, and Valgrind exits 99 on an uninitialised read", async () => {
    const source = `#include <cstdio>
int main(int argc, char**) { int a[2]; if (argc > 1) { int i = 2; a[i] = 1; return a[i]; } int x; if (a[0] > x) std::puts("?"); }
`
    const reply = await run({ "main.cpp": source }, [
      build("main.cpp", ".grader/prog", "-std=c++17 -g"),
      { id: "build-san", argv: ["bash", "-c", "g++ -std=c++17 -g -fsanitize=address,undefined main.cpp -o .grader/san"], timeout_s: 60, write: true },
      { id: "san", argv: [".grader/san", "x"], timeout_s: 10 },
      { id: "valgrind", argv: ["valgrind", "--error-exitcode=99", "-q", ".grader/prog"], timeout_s: 30 },
    ])
    expect(reply.steps[2].stderr).toMatch(/ERROR: AddressSanitizer|runtime error:/)
    expect(reply.steps[3].exit).toBe(99)
  })

  it("a leak is reported by LeakSanitizer", async () => {
    const reply = await run({ "main.cpp": "#include <cstdlib>\nint main() { void* p = std::malloc(100); p = nullptr; return p != nullptr; }\n" }, [
      { id: "build-san", argv: ["bash", "-c", "g++ -std=c++17 -g -fsanitize=address,undefined main.cpp -o .grader/san"], timeout_s: 60, write: true },
      { id: "san", argv: [".grader/san"], timeout_s: 10 },
    ])
    expect(reply.steps[1].stderr).toContain("ERROR: LeakSanitizer")
    expect(reply.steps[1].exit).not.toBe(0)
  })

  it("reading a value never initialised makes Valgrind exit 99", async () => {
    const reply = await run(
      { "main.cpp": "#include <cstdio>\nstruct P { int x, y; P() : x(3) {} };\nint main() { P p; if (p.y > 0) std::puts(\"+\"); else std::puts(\"-\"); }\n" },
      [build("main.cpp", ".grader/prog", "-std=c++17 -g"), { id: "valgrind", argv: ["valgrind", "--error-exitcode=99", "-q", ".grader/prog"], timeout_s: 30 }],
    )
    expect(reply.steps[1].exit).toBe(99)
    expect(reply.steps[1].stderr).toContain("uninitialised")
  })
})

describe("Runner — what a step is given (ADR 0016 amendment)", () => {
  it("a fresh environment: PATH, HOME=/tmp, LANG — never the server's or RUNNER_TOKEN", async () => {
    const reply = await run({}, [
      { id: "env", argv: ["env"], timeout_s: 5 },
      { id: "server-env", argv: ["cat", "/proc/1/environ"], timeout_s: 5 },
    ])
    expect(reply.steps[0].stdout.split("\n").filter(Boolean).sort()).toEqual(["HOME=/tmp", "LANG=C.UTF-8", "PATH=/usr/bin:/bin"])
    expect(reply.steps[1].exit).not.toBe(0)
    expect(JSON.stringify(reply)).not.toContain(TOKEN)
  })

  it("/verify's programs get the same fresh environment", async () => {
    const res = await fetch(`${base}/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({
        source: "#include <cstdio>\nextern char** environ;\nint main() { for (char** e = environ; *e; ++e) std::puts(*e); }\n",
        flags: "-std=c++17",
        check: "stdout",
      }),
    })
    const reply = await res.json()
    expect(reply.runs.run1.stdout.split("\n").filter(Boolean).sort()).toEqual(["HOME=/tmp", "LANG=C.UTF-8", "PATH=/usr/bin:/bin"])
    expect(JSON.stringify(reply)).not.toContain(TOKEN)
  })

  const SERVER_OOM = forServer("open(f'/proc/{p}/oom_score_adj').read().strip()")

  it("every step is the OOM killer's first pick (oom_score_adj 1000), the server is not", async () => {
    const reply = await run({}, [
      { id: "mine", argv: ["cat", "/proc/self/oom_score_adj"], timeout_s: 5 },
      { id: "build", argv: ["cat", "/proc/self/oom_score_adj"], timeout_s: 5, write: true },
      { id: "server", argv: ["python3", "-c", SERVER_OOM], timeout_s: 5 },
    ])
    expect(reply.steps.map((s) => s.stdout.trim())).toEqual(["1000", "1000", "0"])
  })

  it("a program writes no file over 16 MB, a build none over 64 MB", async () => {
    const write = (mb: number) => `head -c ${mb}M /dev/zero > /tmp/big-$$ && echo ok; rm -f /tmp/big-$$`
    const reply = await run({}, [
      { id: "program-15", argv: ["bash", "-c", write(15)], timeout_s: 10 },
      { id: "program-17", argv: ["bash", "-c", write(17)], timeout_s: 10 },
      { id: "build-60", argv: ["bash", "-c", write(60)], timeout_s: 10, write: true },
      { id: "build-70", argv: ["bash", "-c", write(70)], timeout_s: 10, write: true },
    ])
    expect(reply.steps.map((s) => s.stdout.trim())).toEqual(["ok", "", "ok", ""])
  })

  it("every folder a step can write is a sized tmpfs, so the disk can't fill", async () => {
    const reply = await run({}, [
      { id: "df", argv: ["bash", "-c", "stat -f -c %T /tmp /var/tmp /run/lock /dev/shm . && df --output=size -k /tmp | tail -1"], timeout_s: 5 },
      // 5 × 60 MB, each under the build's file limit, overflow the 256 MB /tmp.
      {
        id: "fill",
        argv: ["bash", "-c", "for i in 1 2 3 4 5; do head -c 60M /dev/zero > /tmp/fill-$i || { echo full at $i; break; }; done; rm -f /tmp/fill-*"],
        timeout_s: 30,
        write: true,
      },
    ])
    const [types, size] = [reply.steps[0].stdout.trim().split("\n").slice(0, 5), reply.steps[0].stdout.trim().split("\n")[5]]
    expect(types).toEqual(["tmpfs", "tmpfs", "tmpfs", "tmpfs", "tmpfs"])
    expect(Number(size)).toBe(256 * 1024)
    expect(reply.steps[1].stdout).toContain("full at 5")
  })

  it("the docker tests run the image with docker-compose.yml's security options", () => {
    const compose = readFileSync(new URL("../docker-compose.yml", import.meta.url), "utf-8")
    const service = compose.slice(compose.indexOf("\n  verifier:"), compose.indexOf("\n  lab-worker:"))
    for (const t of SANDBOX_TMPFS) expect(service).toContain(`- ${t}`)
    expect(service).toContain(`cap_add: [${SANDBOX_CAPS.join(", ")}]`)
    expect(service).toContain("cap_drop: [ALL]")
    expect(service).toContain("mem_limit: 1536m")
    expect(service).toContain("pids_limit: 256")
    expect(service).toContain("shm_size: 64m")
    expect(service).toContain('security_opt: ["no-new-privileges:true"]')
    expect(service.match(/^\s+- \/[^\n]*:rw,/gm)).toHaveLength(SANDBOX_TMPFS.length)
    // The test-only settings (#185) are never deployed.
    expect(compose).not.toContain("RUNNER_TEST_")
  })
})

describe("Runner — R15: a full container kills the step, never the server", () => {
  // The Compose service's options with less memory and no swap, so 800 MB can't
  // fit. The step may use 1024 MB (MEMORY_MAX_MB), above the container's 600, so
  // the kernel's OOM killer fires before the server's own poll and picks the step
  // (oom_score_adj 1000 — the test above).
  const LOW_MEMORY = "600m"
  const flags = SANDBOX_FLAGS.map((f, i) => (SANDBOX_FLAGS[i - 1] === "--memory" ? LOW_MEMORY : f))
  let lowMem = { container: "", base: "" }

  beforeAll(async () => {
    expect(flags).not.toEqual(SANDBOX_FLAGS)
    lowMem = await startRunner([...flags, "--memory-swap", LOW_MEMORY])
  }, 30_000)

  afterAll(() => {
    if (lowMem.container) docker("rm", "-f", lowMem.container)
  })

  /** The server's PID and start time (field 22 of /proc/<pid>/stat), read as root from outside the sandbox. */
  const SERVER_STAT = forServer("p, open(f'/proc/{p}/stat').read().rsplit(')', 1)[1].split()[19]")
  const serverStat = () => docker("exec", lowMem.container, "python3", "-c", SERVER_STAT)

  /** Allocates 800 MB and writes every page, so the memory is really used. */
  const HOG = [
    "#include <cstdlib>",
    "#include <cstring>",
    "#include <cstdio>",
    "int main() {",
    "  const size_t mb = 1024 * 1024;",
    "  for (int i = 0; i < 800; ++i) {",
    "    char* p = static_cast<char*>(std::malloc(mb));",
    "    if (!p) { std::puts(\"malloc failed\"); return 1; }",
    "    std::memset(p, i + 1, mb);",
    "  }",
    "  std::puts(\"survived\");",
    "}",
  ].join("\n")

  it("the step comes back killed: memory, the server keeps its PID and start time", async () => {
    const before = serverStat()
    expect(before).toMatch(/^\d+ \d+$/)

    const reply = await run(
      { "main.cpp": HOG },
      [build(), exec("hog", "", 30, { memory_mb: 1024 })],
      {},
      lowMem.base,
    )
    expect(reply.steps[0].exit, reply.steps[0].stderr).toBe(0)
    expect(reply.steps[1]).toMatchObject({ killed: "memory", exit: 137 })
    expect(reply.steps[1].stdout).not.toContain("survived")

    expect(serverStat()).toBe(before)
    expect((await fetch(`${lowMem.base}/health`)).ok).toBe(true)
    // …and it still runs the next job.
    const next = await run({}, [{ id: "echo", argv: ["echo", "ok"], timeout_s: 5 }], {}, lowMem.base)
    expect(next.steps[0].stdout).toBe("ok\n")
  }, 120_000)
})

describe("Runner — R16: nothing a step leaves behind reaches the next step or job", () => {
  /**
   * Every process in the container as `uid state args`, read as root from outside
   * the sandbox (the image has no ps). A zombie shows state Z.
   */
  const PROCS = [
    "import os",
    "for p in filter(str.isdigit, os.listdir('/proc')):",
    "    try:",
    "        st = open(f'/proc/{p}/status').read()",
    "        uid = st.split('\\nUid:')[1].split()[0]",
    "        state = st.split('\\nState:')[1].split()[0]",
    "        args = open(f'/proc/{p}/cmdline', 'rb').read().replace(b'\\x00', b' ').decode(errors='replace')",
    "        print(uid, state, args)",
    "    except (OSError, IndexError):",
    "        pass",
  ].join("\n")
  interface Proc {
    uid: number
    state: string
    args: string
  }
  const procs = (): Proc[] =>
    docker("exec", container, "python3", "-c", PROCS)
      .split("\n")
      .filter(Boolean)
      .map((l) => {
        const [uid, state, ...args] = l.split(" ")
        return { uid: Number(uid), state, args: args.join(" ") }
      })
  // slot_ids: the build uid is 20000 + 2·slot, the run uid 20001 + 2·slot.
  const slotUid = (uid: number) => uid >= 20000 && uid < 30000
  const buildUid = (uid: number) => slotUid(uid) && uid % 2 === 0
  const runUid = (uid: number) => slotUid(uid) && uid % 2 === 1
  /** Live processes of a slot uid of this kind (a build or a run uid), shown for the failure message. */
  const live = (kind: (uid: number) => boolean) =>
    procs()
      .filter((p) => kind(p.uid) && p.state !== "Z")
      .map((p) => `${p.uid} ${p.state} ${p.args}`)

  /** Each leftover kind, started by a step that then ends at once. */
  const LEFTOVERS: Record<string, (m: string) => string> = {
    // Still holds the step's stdout: the server must not wait for its EOF.
    "setsid holding stdout": (m) => `setsid sh -c 'while :; do sleep 1; done' ${m} &`,
    "double-forked daemon": (m) => `( setsid sh -c 'while :; do sleep 1; done' ${m} </dev/null >/dev/null 2>&1 & ) &`,
    "trap '' TERM HUP": (m) => `sh -c 'trap "" TERM HUP; while :; do sleep 1; done' ${m} </dev/null >/dev/null 2>&1 &`,
    "endless forker": (m) => `sh -c 'while :; do sh -c "sleep 30; :" ${m} 2>/dev/null & sleep 0.02; done' ${m} </dev/null >/dev/null 2>&1 &`,
  }
  const marker = () => `leftover-${Math.random().toString(36).slice(2, 10)}`
  const leftover = (kind: string, write: boolean, m = marker()): Step => ({
    id: kind,
    argv: ["bash", "-c", `${LEFTOVERS[kind](m)} sleep 0.3; echo started`],
    timeout_s: 10,
    write,
  })

  it("the probe sees a step's processes while the step runs (so an empty result means something)", async () => {
    const m = marker()
    const job = run({}, [leftover("setsid holding stdout", false, m), { id: "alive", argv: ["sh", "-c", "sleep 3; :", m], timeout_s: 10 }])
    let seen: string[] = []
    for (let i = 0; i < 30 && !seen.some((l) => l.includes("sleep 3")); i++) {
      await pause(100)
      seen = live(runUid)
    }
    expect(seen.filter((l) => l.includes(m))).toHaveLength(1) // the step's own sh; the leftover is gone
    await job
    expect(live(runUid)).toEqual([])
  }, 30_000)

  for (const write of [false, true]) {
    for (const kind of Object.keys(LEFTOVERS)) {
      it(`${write ? "a write step's" : "a program step's"} ${kind}: no process of its uid after the step, the job or the next job`, async () => {
        const [mine, other] = write ? [buildUid, runUid] : [runUid, buildUid]
        // The next step runs as the slot's other uid and keeps the job going while we look.
        const job = run({}, [leftover(kind, write), { id: "wait", argv: ["sleep", "4"], timeout_s: 10, write: !write }])
        let next: string[] = []
        for (let i = 0; i < 40 && !next.some((l) => l.includes("sleep 4")); i++) {
          await pause(100)
          next = live(other)
        }
        expect(next.some((l) => l.includes("sleep 4")), "the next step never started").toBe(true)
        const during = live(mine)
        const reply = await job
        expect(reply.steps[0]).toMatchObject({ exit: 0, killed: null, stdout: "started\n" })
        expect(reply.steps[0].duration_ms).toBeLessThan(1500)
        expect(during).toEqual([])
        expect(live(slotUid)).toEqual([])
        await run({}, [{ id: "next", argv: ["true"], timeout_s: 5 }])
        expect(live(slotUid)).toEqual([])
      }, 30_000)
    }
  }

  it("many jobs in a row leave no zombie of any slot uid", async () => {
    for (let i = 0; i < 10; i++) {
      await run({}, [leftover("endless forker", false), leftover("endless forker", true)])
    }
    const zombies = () => procs().filter((p) => slotUid(p.uid) && p.state === "Z")
    // tini reaps the orphans; give it up to 3 s.
    for (let i = 0; i < 30 && zombies().length; i++) await pause(100)
    expect(zombies()).toEqual([])
  }, 120_000)
})

describe("Runner — a slot that can't be cleaned is closed, re-checked, reopened (#185)", () => {
  // Test-only server settings: a root-only file naming uids the clean-up treats as
  // never clean, and a short re-check interval. Compose sets neither.
  const STUCK_FILE = "/root/stuck-uids"
  // slot_ids: slot 0 = build 20000 / run 20001, slot 1 = build 20002 / run 20003.
  const RUN_UID = [20001, 20003]
  let stuck = { container: "", base: "" }

  beforeAll(async () => {
    stuck = await startRunner([
      ...SANDBOX_FLAGS,
      "-e", `RUNNER_TEST_STUCK_UIDS_FILE=${STUCK_FILE}`,
      "-e", "RUNNER_TEST_RECHECK_S=1",
    ])
  }, 30_000)

  afterAll(() => {
    try {
      // Already gone when the last test made it exit (it runs with --rm).
      if (stuck.container && docker("ps", "-aq", "--filter", `id=${stuck.container}`)) docker("rm", "-f", stuck.container)
    } catch {
      // removed meanwhile
    }
  })

  const setStuck = (uids: number[]) =>
    docker("exec", stuck.container, "sh", "-c", `printf '%s\\n' ${uids.join(" ")} > ${STUCK_FILE}`)
  const health = async () =>
    ((await (await fetch(`${stuck.base}/health`)).json()) as { runner: { running: number; queued: number; concurrency: number; closed: number } }).runner
  const echo = (id = "echo") => run({}, [{ id, argv: ["echo", "ok"], timeout_s: 5 }], {}, stuck.base)
  /** Wait (up to `ms`) until `check` holds. */
  async function until(check: () => Promise<boolean> | boolean, ms: number) {
    for (const end = Date.now() + ms; Date.now() < end; await pause(200)) if (await check()) return true
    return check()
  }

  it("a fresh server reports closed: 0", async () => {
    expect(await health()).toMatchObject({ concurrency: CONCURRENCY, closed: 0, running: 0 })
  })

  it("a job on a slot whose uid stays dirty closes it; jobs still run on the other", async () => {
    // (forced_dirty applies to every clean-up of that uid — after each step and at the job's end.)
    setStuck([RUN_UID[0]])
    // A fresh server hands out slot 0 first.
    expect((await echo()).steps[0].stdout).toBe("ok\n")
    expect((await health()).closed).toBe(1)
    for (let i = 0; i < 3; i++) expect((await echo(`more-${i}`)).steps[0].stdout).toBe("ok\n")
    expect((await health()).closed).toBe(1)
  }, 30_000)

  it("once clean again, the re-check reopens it", async () => {
    setStuck([])
    expect(await until(async () => (await health()).closed === 0, 10_000)).toBe(true)
    // Both slots take jobs again: two 1 s jobs at once end together, not one after the other.
    const started = Date.now()
    const both = await Promise.all([
      run({}, [{ id: "a", argv: ["sleep", "1"], timeout_s: 5 }], {}, stuck.base),
      run({}, [{ id: "b", argv: ["sleep", "1"], timeout_s: 5 }], {}, stuck.base),
    ])
    expect(both.map((r) => r.steps[0].exit)).toEqual([0, 0])
    expect(Date.now() - started).toBeLessThan(1900)
  }, 30_000)

  it("when every slot is closed the server exits (Compose would restart it)", async () => {
    setStuck(RUN_UID)
    // One job per slot (at once, so each takes its own); each reply still comes back.
    await Promise.all([echo("x"), echo("y")])
    const running = () => docker("ps", "-q", "--filter", `id=${stuck.container}`)
    expect(await until(() => running() === "", 15_000)).toBe(true)
  }, 40_000)
})

