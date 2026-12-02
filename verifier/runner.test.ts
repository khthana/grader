// The Runner — `POST /run` of the Verifier service (ADR 0016, #158) — against
// the real image, over HTTP, run with the Compose security options. Needs
// Docker and the image (`docker compose build verifier`, or VERIFIER_IMAGE=<tag>).
// Not part of `npm test`; run `npm run test:verifier`. R1–R10 are the
// acceptance tests of requirement/SPEC_Lab_Grader.md §10.1.
import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { execFileSync } from "node:child_process"

const IMAGE = process.env.VERIFIER_IMAGE ?? "grader-verifier"
const TOKEN = "test-runner-token"
const CONCURRENCY = 2
const QUEUE_MAX = 2

let container = ""
let base = ""

const docker = (...args: string[]) => execFileSync("docker", args, { encoding: "utf-8" }).trim()

beforeAll(async () => {
  container = docker(
    "run", "-d", "--rm",
    "-p", "127.0.0.1::8080",
    "--memory", "1536m", "--pids-limit", "256",
    "--cap-drop", "ALL",
    ...["SETUID", "SETGID", "CHOWN", "DAC_OVERRIDE", "FOWNER", "KILL"].flatMap((c) => ["--cap-add", c]),
    "--security-opt", "no-new-privileges:true",
    "-e", `RUNNER_TOKEN=${TOKEN}`,
    "-e", `RUNNER_CONCURRENCY=${CONCURRENCY}`,
    "-e", `RUNNER_QUEUE_MAX=${QUEUE_MAX}`,
    IMAGE,
  )
  const port = docker("port", container, "8080/tcp").split("\n")[0].split(":").pop()
  base = `http://127.0.0.1:${port}`
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`${base}/health`)).ok) return
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 200))
  }
  throw new Error("the Runner did not start")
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

function post(body: unknown, token: string | null = TOKEN) {
  return fetch(`${base}/run`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  })
}

async function run(files: Record<string, string>, steps: Step[], extra: Record<string, unknown> = {}) {
  const res = await post({
    files: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, b64(v)])),
    steps,
    output_max_kb: 64,
    ...extra,
  })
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
    expect(health.toolchain.compiler).toContain("13.3")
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

  it("R5: a program reaches no network", async () => {
    const net = await program(`#include <sys/socket.h>
#include <cstdio>
int main() { std::puts(socket(AF_INET, SOCK_STREAM, 0) < 0 && socket(AF_INET6, SOCK_DGRAM, 0) < 0 ? "blocked" : "open"); }
`)
    expect(net.stdout.trim()).toBe("blocked")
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
  const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))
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
})
