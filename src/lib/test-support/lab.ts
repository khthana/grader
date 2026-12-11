// Lab test support: a small Lab Pack shaped like Lab 1 (written for the tests —
// the real Lab 1 pack holds the course's solution and stays in local/, never in
// this public repo), a zip builder, and a fake LabRunner that answers each
// Runner step from a script.
import { zipSync, strToU8 } from "fflate"
import type { LabRunner, RunnerIdentity, RunnerReply, RunnerRequest, RunnerStepResult } from "@/lib/labs/runner"
import type { Queryable } from "@/lib/db"
import type { CourseKey } from "@/lib/courses/types"
import type { LabCategory } from "@/lib/labs/category"
import { parseLabPack } from "@/lib/labs/pack"
import { createLab, setLabCategory } from "@/lib/labs/repository"

export const TEST_IDENTITY: RunnerIdentity = {
  compiler: "g++ (Ubuntu 13.3.0-6ubuntu2~24.04.1) 13.3.0",
  valgrind: "valgrind-3.22.0",
  imageDigest: "ubuntu:24.04@sha256:test",
}

/** A pack.json (as written) with every step kind, hint kind and rubric form. */
export function samplePackJson(): Record<string, unknown> {
  return {
    format: 1,
    id: "sample",
    version: 1,
    image: "oop-cpp@sha256:x",
    source: "upload",
    title: "Lab ตัวอย่าง",
    max_points: 10,
    files: [{ name: "lab.cpp", max_kb: 100 }],
    limits: { build_timeout_s: 60, run_timeout_s: 5, valgrind_timeout_s: 30, output_max_kb: 64 },
    steps: [
      { id: "build", kind: "build", cmd: "g++ -std=c++17 -Wall lab.cpp -o .grader/lab" },
      {
        id: "io",
        kind: "io",
        needs: "build",
        bin: ".grader/lab",
        match: "last-line-endswith",
        cases: [
          { id: "T1", label: "ปกติ", stdin: "1\n", expect: "one" },
          { id: "T2", label: "สอง", stdin: "2\n", expect: "two" },
          { id: "T3", label: "ซ่อน", stdin: "3\n", expect: "three", hidden: true },
        ],
      },
      { id: "build-san", kind: "build", count_warnings: false, cmd: "g++ -fsanitize=address lab.cpp -o .grader/san" },
      { id: "san", kind: "io-check", needs: "build-san", bin: ".grader/san", cases: "io", detect: "sanitizer" },
      {
        id: "valgrind",
        kind: "io-check",
        needs: "build",
        bin: ".grader/lab",
        wrapper: ["valgrind", "--error-exitcode=99", "-q"],
        cases: "io",
        detect: "exit-99",
        timeout_s: 30,
      },
      { id: "unit", kind: "run", needs: "build", cmd: "./.grader/check", parse: "pass-lines" },
      { id: "exit", kind: "run", needs: "build", argv: [".grader/lab", "--self-test"], parse: "exit-code" },
    ],
    hints: [
      { id: "printf", label: "ยังใช้ printf/scanf", match: "\\b(printf|scanf)\\s*\\(", rubric: "R2" },
      { id: "no-string", label: "ไม่พบ std::string", absent: "\\bstring\\b(?!\\s*[>.])" },
      { id: "no-tail-comment", label: "ไม่พบคอมเมนต์ท้ายไฟล์", special: "no-tail-comment", rubric: "R5" },
    ],
    hints_visible_to: "both",
    show_tail_comment: true,
    rubric: [
      { id: "R1", label: "compile ไม่มี warning", max: 2, auto: { points: 2, all: ["build.ok", "build.warnings == 0"] } },
      {
        id: "R2",
        label: "ผลถูก",
        max: 3,
        auto: { points: 2, all: ["io.pass(T1,T2,T3)"], mode: "ratio" },
        manual: { points: 1, label: "ดู hint" },
      },
      { id: "R3", label: "สะอาด", max: 1, auto: { points: 1, all: ["san.clean", "valgrind.clean"] } },
      { id: "R4", label: "unit", max: 2, auto: { points: 2, all: ["unit.all_pass", "unit.no_sanitizer_report", "unit.passed >= 2"] } },
      { id: "R5", label: "อธิบาย", max: 2, manual: { points: 2 } },
    ],
  }
}

/** A Lab Pack zip from `{ path: text | bytes }` (pack.json given as an object is JSON-encoded). */
export function zipPack(entries: Record<string, string | Uint8Array | object>): Uint8Array {
  const files: Record<string, Uint8Array> = {}
  for (const [path, value] of Object.entries(entries)) {
    files[path] =
      value instanceof Uint8Array ? value : strToU8(typeof value === "string" ? value : JSON.stringify(value))
  }
  return zipSync(files)
}

type Scripted = Partial<Omit<RunnerStepResult, "id">>
/** What one Runner step answers: by its exact id, or a function of the step. */
export type RunnerScript = Record<string, Scripted | ((step: RunnerRequest["steps"][number]) => Scripted)>

/**
 * A LabRunner answering each step from `script` (exact Runner step id, e.g. "io:T2"),
 * else exit 0 with no output. Records every request it was sent.
 */
export function fakeLabRunner(
  script: RunnerScript = {},
  { identity = TEST_IDENTITY }: { identity?: RunnerIdentity } = {}
): LabRunner & { requests: RunnerRequest[] } {
  const requests: RunnerRequest[] = []
  return {
    requests,
    async identity() {
      return identity
    },
    async run(request): Promise<RunnerReply> {
      requests.push(request)
      return {
        identity,
        steps: request.steps.map((step) => {
          const entry = script[step.id]
          const answer = typeof entry === "function" ? entry(step) : (entry ?? {})
          return { id: step.id, exit: 0, stdout: "", stderr: "", truncated: false, duration_ms: 1, killed: null, ...answer }
        }),
      }
    },
  }
}

/**
 * A whole Lab Pack zip around `samplePackJson()` with one fixture `01.cpp`.
 * Its default expectation passes on `fakeLabRunner()` (every step exit 0);
 * `{ "steps.io.passed": 3 }` fails there (no output matches).
 */
export function samplePackZip(
  expected: Record<string, unknown> = { "steps.build.ok": true },
  packJson: Record<string, unknown> = samplePackJson()
): Uint8Array {
  return zipPack({
    "pack.json": packJson,
    "overlay/check.cpp": "// the unit tests\n",
    "fixtures/01.cpp": "int main() {}\n",
    "fixtures/expected.json": { "01.cpp": expected },
  })
}

/** A Lab marked as a Project Milestone (#213) from the sample pack, titled `title`. */
export async function seedProjectMilestone(
  db: Queryable,
  course: CourseKey,
  createdBy: number,
  opts: { weekId?: number | null; title?: string; category?: LabCategory } = {}
): Promise<number> {
  const parsed = parseLabPack(samplePackZip())
  if (!parsed.ok) throw new Error("sample pack does not parse")
  const { labId } = await createLab(db, course, { weekId: opts.weekId ?? null, bundle: parsed, createdBy })
  if (opts.title) await db.query(`UPDATE labs SET title = $2 WHERE id = $1::int`, [labId, opts.title])
  await setLabCategory(db, course, labId, opts.category ?? "project")
  return labId
}
