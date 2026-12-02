import { describe, it, expect } from "vitest"
import { strToU8 } from "fflate"
import { checkFixtures, compareExpected } from "./fixtures"
import { parseLabPackJson } from "./pack"
import type { LabResult } from "./check"
import { fakeLabRunner, samplePackJson, TEST_IDENTITY } from "@/lib/test-support/lab"

const result: LabResult = {
  identity: TEST_IDENTITY,
  steps: {
    build: { ok: true, warnings: 1, errors: 0, killed: null },
    io: { ok: null, skipped: "needs build" },
  },
  hints: ["printf", "no-string"],
  tail_comment: "",
  auto_score: { R1: 0, R2: 1.5 },
  auto_total: 1.5,
  manual_pending: ["R2"],
}

describe("compareExpected", () => {
  it("a path the result doesn't have never matches — not even an expected null", () => {
    expect(compareExpected(result, { "steps.io.okk": null })).toEqual([{ key: "steps.io.okk", expected: null, actual: undefined }])
  })

  it("compares dotted paths as JSON — arrays in order", () => {
    expect(
      compareExpected(result, {
        "steps.build.warnings": 1,
        "steps.io.ok": null,
        "hints": ["printf", "no-string"],
        "auto_score.R2": 1.5,
        "tail_comment": "",
        "steps.build": { killed: null, errors: 0, warnings: 1, ok: true },
      }),
    ).toEqual([])
    expect(
      compareExpected(result, {
        "steps.build.warnings": 0,
        "hints": ["no-string", "printf"],
        "steps.io.passed": 7,
        "auto_total": 2,
      }),
    ).toEqual([
      { key: "steps.build.warnings", expected: 0, actual: 1 },
      { key: "hints", expected: ["no-string", "printf"], actual: ["printf", "no-string"] },
      { key: "steps.io.passed", expected: 7, actual: undefined },
      { key: "auto_total", expected: 2, actual: 1.5 },
    ])
  })
})

describe("checkFixtures", () => {
  it("checks each fixture through the Runner and reports what didn't match", async () => {
    const parsed = parseLabPackJson(samplePackJson())
    if (!parsed.ok) throw new Error("sample pack")
    const runner = fakeLabRunner({ "io:T1": { stdout: "one" } })
    const src = strToU8("int main() {}\n// ok\n")
    const report = await checkFixtures(
      {
        pack: parsed.pack,
        overlay: {},
        fixtures: [
          { name: "a.cpp", files: { "lab.cpp": src }, expected: { "steps.build.ok": true, "steps.io.failed_ids": ["T2", "T3"] } },
          { name: "b.cpp", files: { "lab.cpp": src }, expected: { "steps.io.passed": 3 } },
        ],
      },
      runner,
    )
    expect(runner.requests).toHaveLength(2)
    // An instructor's check waits ahead of Students' submissions (spec 3.5).
    expect(runner.requests.map((r) => r.priority)).toEqual(["verify", "verify"])
    expect(report.passed).toBe(false)
    expect(report.identity).toEqual(TEST_IDENTITY)
    expect(report.fixtures.map((f) => [f.name, f.mismatches])).toEqual([
      ["a.cpp", []],
      ["b.cpp", [{ key: "steps.io.passed", expected: 3, actual: 1 }]],
    ])
  })
})
