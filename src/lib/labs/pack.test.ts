import { describe, it, expect } from "vitest"
import { existsSync, readFileSync, readdirSync } from "node:fs"
import path from "node:path"
import { strFromU8 } from "fflate"
import { parseLabPack, parseLabPackJson } from "./pack"
import { samplePackJson, zipPack } from "@/lib/test-support/lab"

type Json = Record<string, unknown>
const withPack = (edit: (p: Json & { steps: Json[]; rubric: Json[]; hints: Json[] }) => void) => {
  const p = samplePackJson() as Json & { steps: Json[]; rubric: Json[]; hints: Json[] }
  edit(p)
  return p
}
const errorsOf = (raw: unknown) => {
  const r = parseLabPackJson(raw)
  return r.ok ? [] : r.errors
}

describe("parseLabPackJson", () => {
  it("reads every step kind, hint and rubric form, with defaults filled in", () => {
    const r = parseLabPackJson(samplePackJson())
    if (!r.ok) throw new Error(JSON.stringify(r.errors))
    const { pack } = r
    expect(pack.title).toBe("Lab ตัวอย่าง")
    expect(pack.maxPoints).toBe(10)
    expect(pack.files).toEqual([{ name: "lab.cpp", maxKb: 100 }])
    expect(pack.limits).toEqual({ buildTimeoutS: 60, runTimeoutS: 5, valgrindTimeoutS: 30, outputMaxKb: 64 })
    expect(pack.steps.map((s) => [s.id, s.kind])).toEqual([
      ["build", "build"],
      ["io", "io"],
      ["build-san", "build"],
      ["san", "io-check"],
      ["valgrind", "io-check"],
      ["unit", "run"],
      ["exit", "run"],
    ])
    expect(pack.steps[0]).toMatchObject({ countWarnings: true, needs: null })
    expect(pack.steps[2]).toMatchObject({ countWarnings: false })
    expect(pack.steps[1]).toMatchObject({ needs: "build", match: "last-line-endswith" })
    expect(pack.steps[4]).toMatchObject({ wrapper: ["valgrind", "--error-exitcode=99", "-q"], timeoutS: 30, cases: "io" })
    expect(pack.steps[5]).toMatchObject({ argv: ["bash", "-c", "./.grader/check"], parse: "pass-lines" })
    expect(pack.steps[6]).toMatchObject({ argv: [".grader/lab", "--self-test"], parse: "exit-code" })
    expect(pack.hints.map((h) => h.rule)).toEqual([
      { match: "\\b(printf|scanf)\\s*\\(" },
      { absent: "\\bstring\\b(?!\\s*[>.])" },
      { special: "no-tail-comment" },
    ])
    expect(pack.hintsVisibleTo).toBe("both")
    expect(pack.showTailComment).toBe(true)
    expect(pack.rubric[1]).toMatchObject({ auto: { points: 2, mode: "ratio" }, manual: { points: 1, label: "ดู hint" } })
    expect(pack.rubric[0].auto?.mode).toBe("all")
  })

  it("ignores id, version and image with a notice", () => {
    const r = parseLabPackJson(samplePackJson())
    expect(r.ok && r.notices).toEqual([
      'ไม่ใช้ "id", "version", "image" ใน pack.json — เลข Version ระบบกำหนดเอง และตรวจด้วย Runner ของระบบ',
    ])
    expect(r.ok && r.pack.github).toBeNull()
  })

  // A GitHub pack (#215).
  const githubPack = () =>
    withPack((p) => {
      p.source = "github"
      delete p.files
      p.tag_name = "m1"
      p.required_files = ["src/main.cpp", "README.md"]
      p.repo_max_mb = 5
    })

  it("reads a GitHub pack: tag, required files and size instead of files", () => {
    const r = parseLabPackJson(githubPack())
    if (!r.ok) throw new Error(JSON.stringify(r.errors))
    expect(r.pack.github).toEqual({ tagName: "m1", requiredFiles: ["src/main.cpp", "README.md"], repoMaxMb: 5 })
    expect(r.pack.files).toEqual([])
  })

  it("rejects a bad GitHub pack, and GitHub keys on an upload pack", () => {
    const bad = githubPack()
    bad.files = [{ name: "lab.cpp", max_kb: 1 }]
    bad.tag_name = "../m1"
    bad.required_files = ["../x", "a", "a"]
    bad.repo_max_mb = 51
    expect(errorsOf(bad).map((e) => e.path)).toEqual([
      "files",
      "tag_name",
      "required_files[0]",
      "required_files",
      "repo_max_mb",
    ])
    expect(errorsOf(withPack((p) => void (p.tag_name = "m1"))).map((e) => e.path)).toEqual(["tag_name"])
    expect(errorsOf(withPack((p) => void (p.source = "svn"))).map((e) => e.path)).toEqual(["source"])
  })

  it("reports every error at once, each with its path", () => {
    const raw = withPack((p) => {
      p.format = 2
      delete p.title
      p.max_points = 9
      p.files = [{ name: "../x.cpp", max_kb: 0 }]
      ;(p.limits as Json).run_timeout_s = -1
      p.steps[1].match = "fuzzy"
      ;(p.steps[1].cases as Json[])[1].id = "T1"
      p.steps[3].cases = "nope"
      p.steps[5].parse = "junit"
      p.steps.push({ id: "build", kind: "compile" })
      p.hints[0].match = "(unclosed"
      p.rubric[0].auto = { points: 2, all: ["build.clean"] }
      p.rubric[1].auto = { points: 2, all: ["io.pass(T1,T9)", "build.ok"], mode: "ratio" }
      p.rubric[2].auto = { points: 1, all: ["ghost.ok", "san.clean =="] }
      p.typo = 1
    })
    expect(errorsOf(raw).map((e) => e.path)).toEqual([
      "format",
      "typo",
      "title",
      "files[0].name",
      "files[0].max_kb",
      "limits.run_timeout_s",
      "steps[1].match",
      "steps[1].cases[1].id",
      "steps[3].cases",
      "steps[5].parse",
      "steps[7].id",
      "steps[7].kind",
      "hints[0].match",
      "rubric[0].auto.all[0]",
      "rubric[1].auto.all[0]",
      "rubric[1].auto.mode",
      "rubric[2].auto.all[0]",
      "rubric[2].auto.all[1]",
      "max_points",
    ])
  })

  it("checks needs, rubric points against max, and run having exactly one of argv / cmd", () => {
    const raw = withPack((p) => {
      p.steps[1].needs = "valgrind" // a later step
      p.steps[6].cmd = "true" // argv and cmd both
      ;(p.rubric[1].manual as Json).points = 2 // 2 + 2 > 3
    })
    expect(errorsOf(raw)).toEqual([
      { path: "steps[1].needs", message: 'needs ต้องอ้าง step ที่อยู่ก่อนหน้า ไม่พบ "valgrind"' },
      { path: "steps[6]", message: "step run ต้องมี argv หรือ cmd อย่างใดอย่างหนึ่ง" },
      { path: "rubric[1]", message: "คะแนน auto + manual (4) เกิน max (3)" },
    ])
  })

  it("a hint may name the rubric item it informs; unknown hint keys are errors", () => {
    const linked = parseLabPackJson(
      withPack((p) => {
        delete p.hints[0].rubric
        p.hints[2].rubric = "R3"
      }),
    )
    if (!linked.ok) throw new Error(JSON.stringify(linked.errors))
    expect(linked.pack.hints.map((h) => [h.id, h.rubric])).toEqual([
      ["printf", undefined],
      ["no-string", undefined],
      ["no-tail-comment", "R3"],
    ])

    const raw = withPack((p) => {
      p.hints[0].rubric = "R9"
      p.hints[1].rubric = 2
      delete p.hints[2].rubric
      p.hints[2].rubric_id = "R5"
    })
    // Key errors come while reading hints; rubric links are checked once the rubric is read.
    expect(errorsOf(raw)).toEqual([
      { path: "hints[2].rubric_id", message: 'hint ไม่รู้จัก key "rubric_id"' },
      { path: "hints[0].rubric", message: 'rubric ต้องเป็น id ของข้อใน rubric ไม่พบ "R9"' },
      { path: "hints[1].rubric", message: 'rubric ต้องเป็น id ของข้อใน rubric ไม่พบ "2"' },
    ])
  })

  // Pack Penalties (#214).
  it("reads penalties (none by default) and rejects unknown keys, bad ids, percent outside (0, 100] and a bad when", () => {
    const none = parseLabPackJson(samplePackJson())
    expect(none.ok && none.pack.penalties).toEqual([])

    const ok = parseLabPackJson(
      withPack((p) => {
        p.penalties = [{ id: "warn", label: "มี warning", when: "build.warnings >= 1", percent: 20 }]
      }),
    )
    if (!ok.ok) throw new Error(JSON.stringify(ok.errors))
    expect(ok.pack.penalties).toEqual([{ id: "warn", label: "มี warning", when: "build.warnings >= 1", percent: 20 }])

    const raw = withPack((p) => {
      p.penalties = [
        { id: "a b", label: "x", when: "build.ok", percent: 10 },
        { id: "zero", label: "x", when: "build.ok", percent: 0 },
        { id: "over", label: "x", when: "build.ok", percent: 101 },
        { id: "bad", label: "x", when: "build.oops", percent: 10 },
        // build-san has count_warnings: false — its warnings can't be referred to.
        { id: "san", label: "x", when: "build-san.warnings >= 1", percent: 10 },
        { id: "extra", label: "x", when: "build.ok", percent: 10, waive: true },
        { id: "zero", label: "", when: "build.ok", percent: 100 },
      ]
    })
    expect(errorsOf(raw).map((e) => e.path)).toEqual([
      "penalties[0].id",
      "penalties[1].percent",
      "penalties[2].percent",
      "penalties[3].when",
      "penalties[4].when",
      "penalties[5].waive",
      "penalties[6].id",
      "penalties[6].label",
    ])
    expect(errorsOf(withPack((p) => void (p.penalties = {}))).map((e) => e.path)).toEqual(["penalties"])
  })

  it("is not an object → one error", () => {
    expect(errorsOf([])).toEqual([{ path: "", message: "pack.json ต้องเป็น JSON object" }])
  })
})

describe("parseLabPack (zip)", () => {
  it("a GitHub pack's fixtures are repository-shaped folders; a single-file fixture is refused", () => {
    const json = { ...samplePackJson(), source: "github", tag_name: "m1", required_files: ["lab.cpp"], repo_max_mb: 5 }
    delete (json as Record<string, unknown>).files
    const ok = parseLabPack(
      zipPack({
        "pack.json": json,
        "fixtures/solution/lab.cpp": "int main() {}\n",
        "fixtures/solution/.grader/lab": "fake",
        "fixtures/solution/src/util.h": "#pragma once\n",
        "fixtures/expected.json": { solution: { "steps.build.ok": true } },
      }),
    )
    if (!ok.ok) throw new Error(JSON.stringify(ok.errors))
    expect(Object.keys(ok.fixtures[0].files).sort()).toEqual([".grader/lab", "lab.cpp", "src/util.h"])

    const single = parseLabPack(
      zipPack({ "pack.json": json, "fixtures/01.cpp": "x", "fixtures/expected.json": { "01.cpp": {} } }),
    )
    expect(!single.ok && single.errors.map((e) => e.path)).toEqual(["fixtures/01.cpp"])
  })

  const fixtures = { "fixtures/00_ok.cpp": "int main() {}\n", "fixtures/expected.json": { "00_ok.cpp": { auto_total: 10 } } }

  it("reads pack.json, overlay/ and fixtures/ (files or folders) — at the root or in one folder", () => {
    for (const prefix of ["", "lab1/v1/"]) {
      const zip = zipPack(
        Object.fromEntries(
          Object.entries({ "pack.json": samplePackJson(), "overlay/tests/check.cpp": "// check\n", ...fixtures }).map(([k, v]) => [
            prefix + k,
            v,
          ]),
        ),
      )
      const r = parseLabPack(zip)
      if (!r.ok) throw new Error(JSON.stringify(r.errors))
      expect(Object.keys(r.overlay)).toEqual(["tests/check.cpp"])
      expect(r.fixtures).toHaveLength(1)
      expect(r.fixtures[0].name).toBe("00_ok.cpp")
      expect(strFromU8(r.fixtures[0].files["lab.cpp"])).toBe("int main() {}\n")
      expect(r.fixtures[0].expected).toEqual({ auto_total: 10 })
    }
  })

  it("a fixture folder holds the pack's files by name", () => {
    const zip = zipPack({
      "pack.json": samplePackJson(),
      "fixtures/01_multi/lab.cpp": "int main() {}\n",
      "fixtures/expected.json": { "01_multi": { auto_total: 0 } },
    })
    const r = parseLabPack(zip)
    expect(r.ok && Object.keys(r.fixtures[0].files)).toEqual(["lab.cpp"])
  })

  it("reports a missing or broken pack.json, unmatched fixtures, and an overlay that shadows a Student file", () => {
    expect(parseLabPack(zipPack({ "readme.txt": "x" }))).toEqual({
      ok: false,
      errors: [{ path: "pack.json", message: "ไม่พบ pack.json" }],
    })
    expect(parseLabPack(zipPack({ "pack.json": "{oops" }))).toMatchObject({
      ok: false,
      errors: [{ path: "pack.json", message: expect.stringContaining("JSON") }],
    })
    const r = parseLabPack(
      zipPack({
        "pack.json": samplePackJson(),
        "overlay/lab.cpp": "x",
        "fixtures/00_ok.cpp": "x",
        "fixtures/02_untested.cpp": "x",
        "fixtures/03_dir/other.cpp": "x",
        "fixtures/expected.json": { "00_ok.cpp": {}, "09_missing.cpp": {}, "03_dir": {} },
      }),
    )
    expect(r.ok ? [] : r.errors).toEqual([
      { path: "overlay/lab.cpp", message: 'overlay ต้องไม่มีไฟล์ชื่อเดียวกับที่นักศึกษาส่ง ("lab.cpp")' },
      { path: "fixtures/02_untested.cpp", message: "fixture นี้ไม่มีใน expected.json" },
      { path: "fixtures/03_dir", message: "fixture แบบโฟลเดอร์ต้องมีไฟล์ตรงกับ files ของ pack: lab.cpp" },
      { path: "fixtures/expected.json", message: 'ไม่พบ fixture "09_missing.cpp"' },
    ])
  })

  it("needs fixtures/expected.json with at least one fixture", () => {
    const r = parseLabPack(zipPack({ "pack.json": samplePackJson() }))
    expect(r.ok ? [] : r.errors).toEqual([{ path: "fixtures/expected.json", message: "ต้องมี fixtures/expected.json และ fixture อย่างน้อย 1 ไฟล์" }])
  })

  it("is not a zip → one error", () => {
    expect(parseLabPack(new Uint8Array([1, 2, 3]))).toEqual({ ok: false, errors: [{ path: "", message: "ไฟล์ต้องเป็น zip" }] })
  })

  // The real Lab 1 pack holds the course's solution: it lives in local/ (gitignored), never in this repo.
  const LAB1 = process.env.LAB1_PACK_DIR ?? path.resolve(__dirname, "../../../local/packs/lab1/v1")
  it.skipIf(!existsSync(LAB1))("the Lab 1 pack passes, with the notice for its unused keys", () => {
    const entries: Record<string, Uint8Array> = { "pack.json": readFileSync(path.join(LAB1, "pack.json")) }
    for (const name of readdirSync(path.join(LAB1, "fixtures"))) {
      entries[`fixtures/${name}`] = readFileSync(path.join(LAB1, "fixtures", name))
    }
    const r = parseLabPack(zipPack(entries))
    if (!r.ok) throw new Error(JSON.stringify(r.errors))
    expect(r.notices).toHaveLength(1)
    expect(r.fixtures).toHaveLength(8)
    expect(r.pack.steps).toHaveLength(5)
  })
})
