import { describe, expect, it } from "vitest"
import { resultFor, tallyCommits } from "./commits"
import { conditionError, evalCondition, isPerStudentItem, scoreRubric } from "./rubric"
import type { LabResult } from "./check"
import { parseLabPackJson, type LabStep, type RubricItem } from "./pack"
import { samplePackJson } from "@/lib/test-support/lab"

const steps: LabStep[] = [{ id: "build", kind: "build", cmd: "make", countWarnings: true } as LabStep]
const built = { build: { ok: true, warnings: 0, errors: 0, killed: null } }

describe("commit counts (#216)", () => {
  it("counts per member by GitHub account; no account → unknown; a non-member's counts for no one", () => {
    const tally = tallyCommits([10, 10, 20, null, 99, null], [
      { userId: 1, githubId: 10 },
      { userId: 2, githubId: 20 },
      { userId: 3, githubId: null },
    ])
    expect(tally).toEqual({ by_member: { "1": 2, "2": 1, "3": 0 }, unknown_author: 2 })
  })

  it("commits.mine >= n parses only in a GitHub pack's rubric, never in a penalty", () => {
    expect(conditionError("commits.mine >= 1", steps, { github: true })).toBeNull()
    expect(conditionError("commits.mine >= 1", steps)).toMatch(/เฉพาะ pack ที่ส่งจาก GitHub/)
    expect(conditionError("commits.mine >= 1", steps, { github: true, penalty: true })).toMatch(/penalties/)
    expect(conditionError("commits.mine == 1", steps, { github: true })).toMatch(/ไม่พบ step "commits"/)
    expect(evalCondition("commits.mine >= 2", built, 2)).toBe(true)
    expect(evalCondition("commits.mine >= 2", built, 1)).toBe(false)
    expect(evalCondition("commits.mine >= 0", built)).toBe(false)
  })

  it("an item using it is scored per Student, outside the Team's total", () => {
    const rubric: RubricItem[] = [
      { id: "build", label: "b", max: 2, auto: { points: 2, label: "", all: ["build.ok"], mode: "all" }, manual: null },
      { id: "team", label: "t", max: 1, auto: { points: 0.5, label: "", all: ["build.ok", "commits.mine >= 1"], mode: "all" }, manual: { points: 0.5, label: "README" } },
    ]
    expect(isPerStudentItem(rubric[1])).toBe(true)
    const score = scoreRubric(rubric, built, { "1": 3, "2": 0 })
    expect(score).toEqual({
      auto_score: { build: 2 },
      auto_total: 2,
      manual_pending: ["team"],
      member_score: { "1": { team: 0.5 }, "2": { team: 0 } },
    })
    const result = { ...score, steps: built, hints: [], identity: {} } as unknown as LabResult
    expect(resultFor(result, 1)).toMatchObject({ auto_total: 2.5, auto_score: { build: 2, team: 0.5 } })
    expect(resultFor(result, 2)).toMatchObject({ auto_total: 2, auto_score: { build: 2, team: 0 } })
    expect(resultFor(result, 7)).toMatchObject({ auto_total: 2, auto_score: { build: 2 } })
    expect(scoreRubric([rubric[0]], built, { "1": 3 }).member_score).toBeUndefined()
  })

  it("a pack: an upload Lab's rubric or any penalty using commits.mine is refused; a GitHub pack's rubric takes it", () => {
    const sample = samplePackJson()
    const rubric = (sample.rubric as { id: string }[]).map((r) =>
      r.id === "R5" ? { ...r, auto: { points: 1, all: ["commits.mine >= 1"] }, manual: { points: 1 } } : r
    )
    const upload = parseLabPackJson({ ...sample, rubric })
    expect(upload.ok).toBe(false)
    const github = { ...sample, rubric, source: "github", tag_name: "m1", required_files: ["lab.cpp"], repo_max_mb: 1 }
    delete (github as Record<string, unknown>).files
    expect(parseLabPackJson(github).ok).toBe(true)
    const penalty = parseLabPackJson({ ...github, penalties: [{ id: "p", label: "x", when: "commits.mine >= 1", percent: 10 }] })
    expect(penalty.ok).toBe(false)
  })
})
