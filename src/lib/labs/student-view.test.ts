import { describe, expect, it } from "vitest"
import { fakeLabRunner, samplePackJson, samplePackZip, type RunnerScript } from "@/lib/test-support/lab"
import { checkSubmission } from "./check"
import { parseLabPack, parseLabPackJson, type LabPack } from "./pack"
import { killedText, labSubmissionFor, studentLabResult, type StudentLabResult, type StudentLabStep } from "./student-view"
import type { LabSubmissionRecord } from "./submissions"

const SECRET = "SECRET-HIDDEN"
const bundle = (() => {
  const p = parseLabPack(samplePackZip())
  if (!p.ok) throw new Error("pack")
  return p
})()

function packWith(change: (json: Record<string, unknown>) => void): LabPack {
  const json = samplePackJson()
  change(json)
  const p = parseLabPackJson(json)
  if (!p.ok) throw new Error(JSON.stringify(p.errors))
  return p.pack
}

async function check(script: RunnerScript, source = "int main() { printf(\"x\"); }\n", pack = bundle.pack) {
  const { result, logs } = await checkSubmission({ pack, overlay: bundle.overlay }, { "lab.cpp": new TextEncoder().encode(source) }, fakeLabRunner(script))
  return { result, logs, view: studentLabResult(pack, result, logs) }
}

const step = (view: StudentLabResult, id: string) => view.steps.find((s) => s.id === id)!
type Shown<K extends StudentLabStep["kind"]> = Extract<StudentLabStep, { kind: K; skipped: false }>
function shown<K extends StudentLabStep["kind"]>(view: StudentLabResult, id: string, kind: K): Shown<K> {
  const s = step(view, id)
  if (s.skipped || s.kind !== kind) throw new Error(`${id} is not a shown ${kind} step`)
  return s as Shown<K>
}

// T1 passes; T2 fails (visible) with a stdout ending in <script>; T3 (hidden) fails and
// prints the secret; the sanitizer reports on T2 and on hidden T3; Valgrind is killed on T1.
const RICH: RunnerScript = {
  build: { stderr: "lab.cpp:1:1: warning: unused [-Wunused]\n" + Array.from({ length: 30 }, (_, i) => `line ${i}`).join("\n") },
  "io:T1": { stdout: "one\n" },
  "io:T2": { stdout: "first\n<script>alert(1)</script>\n" },
  "io:T3": { stdout: `${SECRET}\n` },
  "san:T2": { stderr: "==1==ERROR: AddressSanitizer: heap-buffer-overflow\n" + Array.from({ length: 20 }, (_, i) => `#${i}`).join("\n") },
  "san:T3": { stderr: `==1==ERROR: AddressSanitizer: ${SECRET}\n` },
  "valgrind:T1": { exit: 137, killed: "timeout" },
}

describe("studentLabResult", () => {
  it("compile: pass / warnings / the first 20 lines", async () => {
    const { view } = await check(RICH)
    const build = shown(view, "build", "build")
    expect(build).toMatchObject({ ok: true, warnings: 1, errors: 0, killed: null })
    expect(build.output).toHaveLength(20)
    expect(build.output[0]).toBe("lab.cpp:1:1: warning: unused [-Wunused]")
  })

  it("I/O: a failed visible case shows its input, expected output and the last line, as text", async () => {
    const { view } = await check(RICH)
    const io = shown(view, "io", "io")
    expect(io).toMatchObject({ ok: false, passed: 1, total: 3 })
    expect(io.cases).toEqual([
      { id: "T1", label: "ปกติ", hidden: false, passed: true, killed: null, failure: null },
      {
        id: "T2",
        label: "สอง",
        hidden: false,
        passed: false,
        killed: null,
        failure: { input: "2\n", expected: "two", lastLine: "<script>alert(1)</script>" },
      },
      { id: "T3", label: "ซ่อน", hidden: true, passed: false, killed: null, failure: null },
    ])
  })

  it("sanitizer / Valgrind: each visible case that reported with its first 10 lines; a hidden one label + result only", async () => {
    const { view } = await check(RICH)
    const san = shown(view, "san", "io-check")
    expect(san.clean).toBe(false)
    const cases = san.cases
    expect(cases.map((c) => [c.id, c.report, c.output.length])).toEqual([
      ["T1", false, 0],
      ["T2", true, 10],
      ["T3", true, 0],
    ])
    expect(cases[1].output[0]).toBe("==1==ERROR: AddressSanitizer: heap-buffer-overflow")
    expect(shown(view, "valgrind", "io-check").cases[0]).toMatchObject({
      report: true,
      killed: "ใช้เวลานานเกิน 30 วินาที (loop ไม่จบ หรือรอ input ที่ไม่มี?)",
    })
  })

  it("a step skipped by `needs` is shown as skipped only", async () => {
    const { view } = await check({ build: { exit: 1, stderr: "lab.cpp:1: error: x\n" } })
    expect(step(view, "build")).toMatchObject({ ok: false, errors: 1 })
    expect(step(view, "io")).toEqual({ id: "io", label: "io", kind: "io", skipped: true })
  })

  it("a run step: ok, killed, passed / total — never its output", async () => {
    const { view } = await check({ unit: { stdout: "[PASS] a\n[FAIL] b\npassed 1/2\n" } })
    expect(step(view, "unit")).toEqual({ id: "unit", label: "unit", kind: "run", skipped: false, ok: true, killed: null, passed: 1, total: 2 })
  })

  it("hints by label when shown to both; none when the pack keeps them for the instructor", async () => {
    expect((await check({})).view.hints).toContainEqual({ id: "printf", label: "ยังใช้ printf/scanf" })
    const instructorOnly = packWith((j) => (j.hints_visible_to = "instructor"))
    expect((await check({}, undefined, instructorOnly)).view.hints).toBeNull()
  })

  it("the automatic score per rubric item and the items waiting for the instructor", async () => {
    const { view, result } = await check(RICH)
    expect(view.autoTotal).toBe(result.auto_total)
    expect(view.manualPending).toEqual(["R2", "R5"])
    expect(view.rubric.find((r) => r.id === "R5")).toEqual({ id: "R5", label: "อธิบาย", max: 2, auto: null, manual: { points: 2, label: "" } })
    expect(view.rubric.find((r) => r.id === "R1")?.auto).toEqual({ points: 2, earned: 0 })
  })

  // Pack Penalties (#214): each applied one by its label and percent — never its condition.
  it("the applied Pack Penalties with their labels", async () => {
    const penalised = packWith((j) => {
      j.penalties = [
        { id: "warn", label: "มี warning", when: "build.warnings >= 1", percent: 20 },
        { id: "fail", label: "build ไม่ผ่าน", when: "build.errors >= 1", percent: 100 },
      ]
    })
    const { view, result } = await check(RICH, undefined, penalised)
    expect(result.penalties).toEqual(["warn"])
    expect(view.penalties).toEqual([{ id: "warn", label: "มี warning", percent: 20 }])
    // The sample pack has manual items: the score after them waits for the review.
    expect(view.scoreAfterPenalties).toBeNull()
    expect((await check({}, undefined, penalised)).view.penalties).toEqual([])
  })

  it("a result checked before Pack Penalties (no penalties key) applies none", async () => {
    const { result, logs } = await check(RICH)
    const old = { ...result }
    delete old.penalties
    expect(studentLabResult(bundle.pack, old, logs).penalties).toEqual([])
  })
})

describe("killedText", () => {
  it.each([
    ["timeout", "ใช้เวลานานเกิน 5 วินาที (loop ไม่จบ หรือรอ input ที่ไม่มี?)"],
    ["memory", "ใช้หน่วยความจำเกินที่กำหนด"],
    ["output", "พิมพ์ผลยาวเกิน 64 KB"],
    [null, null],
  ] as const)("%s", (killed, text) => {
    expect(killedText(killed, { timeoutS: 5, outputMaxKb: 64 })).toBe(text)
  })
})

describe("labSubmissionFor", () => {
  async function record(): Promise<LabSubmissionRecord> {
    const { result, logs } = await check(RICH)
    return {
      id: 7,
      versionId: 1,
      userId: 3,
      members: [3],
      memberNames: {},
      commit: null,
      submittedAt: "2026-12-02T09:00:00.000Z",
      isLate: true,
      status: "checked",
      queuePosition: null,
      autoTotal: result.auto_total,
      penalties: result.penalties ?? [],
      counted: true,
      files: { "lab.cpp": { text: `// ${SECRET} source\n`, sha256: "abc" } },
      result,
      logs,
      error: "Runner ไม่รับงานนี้",
      checkedAt: "2026-12-02T09:01:00.000Z",
    }
  }

  it.each([
    ["Student", { staff: false }, false],
    ["staff", { staff: true }, true],
  ])("%s", async (_who, viewer, seesRaw) => {
    const sub = await record()
    const view = labSubmissionFor(viewer, bundle.pack, sub)
    expect(view).toMatchObject({ id: 7, isLate: true, status: "checked", counted: true, files: ["lab.cpp"] })
    expect(view.result?.autoTotal).toBe(sub.autoTotal)
    expect("staff" in view).toBe(seesRaw)
    if (seesRaw) expect(view.staff).toEqual({ result: sub.result, logs: sub.logs, error: sub.error })
  })

  // Result Release (#163): the manual points and comment only once released.
  describe("manual review", () => {
    const review = { scores: { R5: 1.5 }, comment: "อธิบายดี", given: { R5: { by: 9, at: "2026-12-02T10:00:00.000Z", bulk: false } } }

    it("before release: waiting for the instructor, no points or comment", async () => {
      const view = labSubmissionFor({ staff: false }, bundle.pack, await record(), { releasedAt: null, review })
      expect(view.manual).toEqual({ released: false })
      expect(JSON.stringify(view)).not.toContain("อธิบายดี")
    })

    it("after release: each manual item's points, the total with the automatic score, the comment", async () => {
      const sub = await record()
      const view = labSubmissionFor({ staff: false }, bundle.pack, sub, { releasedAt: "2026-12-03T00:00:00.000Z", review })
      expect(view.manual).toEqual({
        released: true,
        items: [
          { id: "R2", label: expect.any(String), points: 1, earned: null },
          { id: "R5", label: "อธิบาย", points: 2, earned: 1.5 },
        ],
        comment: "อธิบายดี",
        total: sub.autoTotal! + 1.5,
      })
    })

    it("an unchecked submission has no manual part to show", async () => {
      const sub = { ...(await record()), status: "queued" as const, result: null, logs: null }
      expect(labSubmissionFor({ staff: false }, bundle.pack, sub, { releasedAt: "2026-12-03T00:00:00.000Z", review }).manual).toBeNull()
    })

    it("a Lab with no manual part never says it is waiting for the instructor", async () => {
      const pack = { ...bundle.pack, rubric: bundle.pack.rubric.map((r) => ({ ...r, manual: null })) }
      expect(labSubmissionFor({ staff: false }, pack, await record(), { releasedAt: null, review }).manual).toBeNull()
    })

    it("without a release given (the reviewer's own view) there is no manual part", async () => {
      expect(labSubmissionFor({ staff: true }, bundle.pack, await record()).manual).toBeNull()
    })

    it("never says who scored it or when", async () => {
      const view = labSubmissionFor({ staff: false }, bundle.pack, await record(), { releasedAt: "2026-12-03T00:00:00.000Z", review })
      expect(JSON.stringify(view.manual)).not.toMatch(/given|"by"|graded/)
    })
  })

  it("an unchecked submission has no result", async () => {
    const view = labSubmissionFor({ staff: false }, bundle.pack, { ...(await record()), status: "queued", queuePosition: 2, result: null, logs: null })
    expect(view).toMatchObject({ status: "queued", queuePosition: 2, result: null })
  })

  // Deep walk: nothing a Student is sent carries a hidden case's input / expected
  // output / output, the pack's commands or overlay, the logs, the error or the tail comment.
  it("a Student's view leaks nothing outside the allow-list", async () => {
    const sub = await record()
    const view = labSubmissionFor({ staff: false }, bundle.pack, sub)
    const FORBIDDEN_KEYS = ["stdin", "expect", "cmd", "argv", "wrapper", "rule", "overlay", "fixtures", "pack", "logs", "error", "tail_comment", "stdout", "stderr", "staff", "text", "sha256"]
    const hidden = bundle.pack.steps.flatMap((s) => (s.kind === "io" ? s.cases.filter((c) => c.hidden) : []))
    const forbiddenValues = [SECRET, ...hidden.flatMap((c) => [c.stdin, c.expect]), "Runner ไม่รับงานนี้", "unit tests"]
    const walk = (v: unknown, path: string) => {
      if (typeof v === "string") {
        for (const bad of forbiddenValues) expect(v.includes(bad), `${path} = ${v}`).toBe(false)
      } else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}[${i}]`))
      else if (v && typeof v === "object") {
        for (const [k, x] of Object.entries(v)) {
          expect(FORBIDDEN_KEYS, `${path}.${k}`).not.toContain(k)
          walk(x, `${path}.${k}`)
        }
      }
    }
    walk(view, "view")
  })
})
