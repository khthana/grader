// A Lab Pack's fixtures (SPEC_Lab_Grader §5.1, #159): each sample submission is
// checked like a Student's, and its result must give what expected.json says —
// a pack whose fixtures don't is never used. expected.json keys are dotted
// paths into the result (`steps.io.failed_ids`, `auto_score.R2`).
import { checkSubmission, type LabResult } from "./check"
import type { LabFixture, LabPack } from "./pack"
import type { LabRunner, RunnerIdentity } from "./runner"

export interface FixtureMismatch {
  key: string
  expected: unknown
  /** undefined when the result has nothing at that path (a misspelled key never passes). */
  actual: unknown
}

export interface FixtureCheck {
  name: string
  mismatches: FixtureMismatch[]
  result: LabResult
}

export interface FixturesReport {
  passed: boolean
  identity: RunnerIdentity | null
  fixtures: FixtureCheck[]
}

/** The value at a dotted path (`steps.io.passed`), or undefined when there is none. */
function valueAt(result: unknown, key: string): unknown {
  let value: unknown = result
  for (const part of key.split(".")) {
    if (typeof value !== "object" || value === null || !(part in value)) return undefined
    value = (value as Record<string, unknown>)[part]
  }
  return value
}

/** Equal as JSON values: arrays in order, objects whatever their key order. */
function sameJson(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => sameJson(v, b[i]))
  }
  if (typeof a === "object" && a !== null && typeof b === "object" && b !== null) {
    const ka = Object.keys(a)
    const kb = Object.keys(b)
    return ka.length === kb.length && ka.every((k) => k in b && sameJson((a as never)[k], (b as never)[k]))
  }
  return a === b
}

/** Every expected key the result doesn't give, in expected.json's order. */
export function compareExpected(result: LabResult, expected: Record<string, unknown>): FixtureMismatch[] {
  return Object.entries(expected)
    .map(([key, want]) => ({ key, expected: want, actual: valueAt(result, key) }))
    .filter((m) => !sameJson(m.expected, m.actual))
}

/** Checks every fixture (one at a time — the Runner has few slots) against its expected result. */
export async function checkFixtures(
  bundle: { pack: LabPack; overlay: Record<string, Uint8Array>; fixtures: LabFixture[] },
  runner: LabRunner,
): Promise<FixturesReport> {
  const fixtures: FixtureCheck[] = []
  for (const fixture of bundle.fixtures) {
    // The instructor checking a pack goes ahead of Students' submissions.
    const { result } = await checkSubmission(bundle, fixture.files, runner, "verify")
    fixtures.push({ name: fixture.name, mismatches: compareExpected(result, fixture.expected), result })
  }
  return {
    passed: fixtures.every((f) => f.mismatches.length === 0),
    identity: fixtures[0]?.result.identity ?? null,
    fixtures,
  }
}
