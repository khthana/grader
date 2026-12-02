// The Lab 1 pack's fixtures through `checkSubmission` and the real Runner
// (`POST /run` of the Verifier image, run with the Compose security options) —
// each must give exactly what its expected.json says (#159). The pack holds the
// course's solution, so it lives in local/packs/lab1/v1 (gitignored) or
// LAB1_PACK_DIR, never in this public repo; skipped when it is absent.
// Not part of `npm test`; run `npm run test:verifier`.
import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { execFileSync } from "node:child_process"
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs"
import path from "node:path"
import { zipSync } from "fflate"
import { parseLabPack } from "@/lib/labs/pack"
import { checkFixtures } from "@/lib/labs/fixtures"
import { createHttpLabRunner } from "@/lib/labs/runner"

const IMAGE = process.env.VERIFIER_IMAGE ?? "grader-verifier"
const TOKEN = "test-runner-token"
const LAB1 = process.env.LAB1_PACK_DIR ?? path.resolve(__dirname, "../local/packs/lab1/v1")
const HAVE_PACK = existsSync(path.join(LAB1, "pack.json"))

let container = ""
let base = ""
const docker = (...args: string[]) => execFileSync("docker", args, { encoding: "utf-8" }).trim()

describe.skipIf(!HAVE_PACK)("Lab 1 fixtures through the Runner", () => {
  beforeAll(async () => {
    container = docker(
      "run", "-d", "--rm",
      "-p", "127.0.0.1::8080",
      "--memory", "1536m", "--pids-limit", "256",
      "--cap-drop", "ALL",
      ...["SETUID", "SETGID", "CHOWN", "DAC_OVERRIDE", "FOWNER", "KILL"].flatMap((c) => ["--cap-add", c]),
      "--security-opt", "no-new-privileges:true",
      "-e", `RUNNER_TOKEN=${TOKEN}`,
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

  it("every fixture gives what expected.json says", async () => {
    const entries: Record<string, Uint8Array> = { "pack.json": readFileSync(path.join(LAB1, "pack.json")) }
    for (const dir of ["overlay", "fixtures"]) {
      const root = path.join(LAB1, dir)
      if (!existsSync(root)) continue
      for (const name of readdirSync(root, { recursive: true, encoding: "utf-8" })) {
        const file = path.join(root, name)
        if (statSync(file).isFile()) entries[`${dir}/${name.split(path.sep).join("/")}`] = readFileSync(file)
      }
    }
    const parsed = parseLabPack(zipSync(entries))
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors))

    const report = await checkFixtures(parsed, createHttpLabRunner({ url: base, token: TOKEN }))
    expect(report.fixtures.map((f) => [f.name, f.mismatches])).toEqual(parsed.fixtures.map((f) => [f.name, []]))
    expect(report.passed).toBe(true)
    expect(report.identity?.compiler).toMatch(/13\.3\.0/)
  }, 300_000)
})
