import { describe, it, expect, beforeEach } from "vitest"
import type { Queryable } from "@/lib/db"
import { courseFixture } from "@/lib/test-support/db"
import { fakeLabRunner, samplePackZip, TEST_IDENTITY } from "@/lib/test-support/lab"
import type { CourseRecord } from "@/lib/courses/types"
import { parseLabPack } from "./pack"
import { createLab, getLabForCourse } from "./repository"
import { processNextRun } from "./queue"
import { claimNextRun, enqueueRun, finishRun, STUCK_AFTER_MS } from "./runs"
import { RunnerRejectedError, RunnerUnavailableError, type LabRunner } from "./runner"

let db: Queryable
let course: CourseRecord
let insId: number
const T0 = new Date("2026-12-02T09:00:00Z")
const at = (ms: number) => new Date(T0.getTime() + ms)

beforeEach(async () => {
  const f = await courseFixture()
  db = f.db
  course = f.course
  insId = f.ins.id
})

async function newLab(zip = samplePackZip(), now = T0) {
  const parsed = parseLabPack(zip)
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors))
  return createLab(db, course, { weekId: null, bundle: parsed, createdBy: insId, now })
}

async function runRow(id: number) {
  const { rows } = await db.query("SELECT status, tries, started_at, finished_at, result, error FROM lab_runs WHERE id = $1", [id])
  return rows[0]
}

describe("createLab", () => {
  it("writes the Lab, Version 1 pending and one queued fixtures run", async () => {
    const { labId, versionId } = await newLab()
    const lab = await getLabForCourse(db, course, labId)
    expect(lab).toMatchObject({ title: "Lab ตัวอย่าง", versionNo: 1, fixturesStatus: "pending" })
    const { rows } = await db.query("SELECT kind, status, lab_version_id FROM lab_runs")
    expect(rows).toEqual([{ kind: "fixtures", status: "queued", lab_version_id: versionId }])
  })
})

describe("claimNextRun", () => {
  it("claims by priority — Fixtures, then Student submissions, then regrade — then by age", async () => {
    const { versionId } = await newLab(samplePackZip(), at(5000))
    await db.query("DELETE FROM lab_runs")
    const regrade = await enqueueRun(db, { kind: "regrade", labVersionId: versionId }, at(0))
    const late = await enqueueRun(db, { kind: "submission", labVersionId: versionId }, at(2000))
    const early = await enqueueRun(db, { kind: "submission", labVersionId: versionId }, at(1000))
    const fixtures = await enqueueRun(db, { kind: "fixtures", labVersionId: versionId }, at(3000))
    const order = []
    for (let i = 0; i < 4; i++) order.push((await claimNextRun(db, at(10_000)))!.id)
    expect(order).toEqual([fixtures, early, late, regrade])
    expect(await claimNextRun(db, at(10_000))).toBeNull()
  })

  it("claims a run once — a second claim never gets the same run", async () => {
    await newLab()
    const [a, b] = await Promise.all([claimNextRun(db, T0), claimNextRun(db, T0)])
    expect([a, b].filter(Boolean)).toHaveLength(1)
  })

  it("puts a run left running past its time back in the queue", async () => {
    await newLab()
    const first = (await claimNextRun(db, T0))!
    expect(await claimNextRun(db, at(STUCK_AFTER_MS - 1))).toBeNull()
    const again = await claimNextRun(db, at(STUCK_AFTER_MS + 1))
    expect(again).toMatchObject({ id: first.id, tries: 2 })
  })

  it("a stale worker's result is dropped once its run was claimed again", async () => {
    await newLab()
    const stale = (await claimNextRun(db, T0))!
    const fresh = (await claimNextRun(db, at(STUCK_AFTER_MS + 1)))!
    expect(await finishRun(db, stale, { status: "done", result: { from: "stale" } }, at(STUCK_AFTER_MS + 2))).toBe(false)
    expect(await finishRun(db, fresh, { status: "done", result: { from: "fresh" } }, at(STUCK_AFTER_MS + 3))).toBe(true)
    expect((await runRow(fresh.id)).result).toEqual({ from: "fresh" })
  })
})

describe("processNextRun — fixtures", () => {
  it("nothing queued → null", async () => {
    expect(await processNextRun(db, fakeLabRunner(), T0)).toBeNull()
  })

  it("every fixture as expected → the Version passes, with the Runner Identity", async () => {
    const { labId } = await newLab()
    const runner = fakeLabRunner()
    const done = await processNextRun(db, runner, at(1000))
    expect(done).toMatchObject({ kind: "fixtures", outcome: "done" })
    expect(runner.requests).toHaveLength(1)
    const lab = await getLabForCourse(db, course, labId)
    expect(lab?.fixturesStatus).toBe("passed")
    expect(lab?.versions[0]).toMatchObject({
      fixturesStatus: "passed",
      identity: TEST_IDENTITY,
      checkedAt: at(1000).toISOString(),
    })
    expect(lab?.versions[0].fixturesReport?.fixtures.map((f) => [f.name, f.mismatches])).toEqual([["01.cpp", []]])
    expect(await runRow(done!.runId)).toMatchObject({ status: "done", result: { passed: true } })
    expect(await processNextRun(db, runner, at(2000))).toBeNull()
  })

  it("a fixture that doesn't match → the Version fails, with its mismatches", async () => {
    const { labId } = await newLab(samplePackZip({ "steps.io.passed": 3 }))
    await processNextRun(db, fakeLabRunner(), at(1000))
    const lab = await getLabForCourse(db, course, labId)
    expect(lab?.fixturesStatus).toBe("failed")
    expect(lab?.versions[0].fixturesReport?.fixtures[0].mismatches).toEqual([
      { key: "steps.io.passed", expected: 3, actual: 0 },
    ])
  })

  it("the Runner unreachable → the run goes back to the queue, the Version stays pending", async () => {
    const { labId } = await newLab()
    const down: LabRunner = {
      identity: async () => {
        throw new RunnerUnavailableError("ECONNREFUSED")
      },
      run: async () => {
        throw new RunnerUnavailableError("ECONNREFUSED")
      },
    }
    const r = await processNextRun(db, down, at(1000))
    expect(r).toMatchObject({ outcome: "retry" })
    expect(await runRow(r!.runId)).toMatchObject({ status: "queued", started_at: null, error: "ติดต่อ Runner ไม่ได้ (ECONNREFUSED)" })
    expect((await getLabForCourse(db, course, labId))?.fixturesStatus).toBe("pending")
  })

  it("the Runner refusing the job → the run errors and the Version fails with the reason", async () => {
    const { labId } = await newLab()
    const refusing: LabRunner = {
      identity: async () => TEST_IDENTITY,
      run: async () => {
        throw new RunnerRejectedError("files too large")
      },
    }
    const r = await processNextRun(db, refusing, at(1000))
    expect(r).toMatchObject({ outcome: "error" })
    expect(await runRow(r!.runId)).toMatchObject({ status: "error", error: "Runner ไม่รับงานนี้: files too large" })
    const lab = await getLabForCourse(db, course, labId)
    expect(lab?.versions[0]).toMatchObject({ fixturesStatus: "failed", fixturesError: "Runner ไม่รับงานนี้: files too large" })
  })

  it("a deleted Lab takes its queued runs with it", async () => {
    const { labId } = await newLab()
    await db.query("DELETE FROM labs WHERE id = $1", [labId])
    expect(await processNextRun(db, fakeLabRunner(), T0)).toBeNull()
  })
})
