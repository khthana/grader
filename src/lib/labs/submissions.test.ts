import { describe, it, expect, beforeEach } from "vitest"
import type { Queryable } from "@/lib/db"
import { courseFixture } from "@/lib/test-support/db"
import { createUser } from "@/lib/users/repository"
import { fakeLabRunner, samplePackZip, TEST_IDENTITY } from "@/lib/test-support/lab"
import type { CourseRecord } from "@/lib/courses/types"
import { parseLabPack } from "./pack"
import { createLab } from "./repository"
import { processNextRun } from "./queue"
import { claimNextRun, enqueueRun, queuePosition } from "./runs"
import { RunnerRejectedError, type LabRunner } from "./runner"
import { createLabSubmission, getLabSubmission, listLabSubmissions } from "./submissions"
import type { LabFile } from "./upload"

let db: Queryable
let course: CourseRecord
let lab: { labId: number; versionId: number }
let ann: number
let ben: number
const T0 = new Date("2026-12-02T09:00:00Z")
const at = (ms: number) => new Date(T0.getTime() + ms)
const files = (text = "int main() {}\n"): Record<string, LabFile> => ({ "lab.cpp": { text, sha256: "x" } })

beforeEach(async () => {
  const f = await courseFixture()
  db = f.db
  course = f.course
  const parsed = parseLabPack(samplePackZip())
  if (!parsed.ok) throw new Error("pack")
  lab = await createLab(db, course, { weekId: null, bundle: parsed, createdBy: f.ins.id, now: T0 })
  await db.query("DELETE FROM lab_runs") // the Fixtures run — these tests are about submissions
  ann = (await createUser(db, { email: "ann@x", name: "Ann" })).id
  ben = (await createUser(db, { email: "ben@x", name: "Ben" })).id
})

const submit = (userId: number, ms: number, text?: string) =>
  createLabSubmission(db, { labId: lab.labId, versionId: lab.versionId, userId, files: files(text), submittedAt: at(ms), isLate: false })

const statuses = async (userId: number) => (await listLabSubmissions(db, lab.labId, userId)).map((s) => [s.id, s.status])

describe("submitting again", () => {
  it("while the previous one is queued → it is superseded and the new one takes its place", async () => {
    const a1 = await submit(ann, 0)
    const b1 = await submit(ben, 1000)
    const a2 = await submit(ann, 2000)
    expect(await statuses(ann)).toEqual([
      [a2, "queued"],
      [a1, "superseded"],
    ])
    // Ann's new one keeps her old place — ahead of Ben, who sent after her first.
    const order = [(await claimNextRun(db, at(3000)))!.submissionId, (await claimNextRun(db, at(3000)))!.submissionId]
    expect(order).toEqual([a2, b1])
    expect(await claimNextRun(db, at(3000))).toBeNull()
  })

  it("while the previous one is running → the new one queues behind everyone", async () => {
    const a1 = await submit(ann, 0)
    await claimNextRun(db, at(500))
    const b1 = await submit(ben, 1000)
    const a2 = await submit(ann, 2000)
    expect(await statuses(ann)).toEqual([
      [a2, "queued"],
      [a1, "running"],
    ])
    expect((await claimNextRun(db, at(3000)))!.submissionId).toBe(b1)
    expect((await claimNextRun(db, at(3000)))!.submissionId).toBe(a2)
  })
})

describe("queue position", () => {
  it("counts the runs claimed before it, Fixtures first", async () => {
    await submit(ann, 1000)
    await submit(ben, 2000)
    await enqueueRun(db, { kind: "fixtures", labVersionId: lab.versionId }, at(3000))
    const [benNow] = await listLabSubmissions(db, lab.labId, ben)
    expect(benNow.queuePosition).toBe(3)
    const [annNow] = await listLabSubmissions(db, lab.labId, ann)
    expect(annNow.queuePosition).toBe(2)
    await claimNextRun(db, at(4000)) // the Fixtures run
    await claimNextRun(db, at(4000)) // Ann's
    expect((await listLabSubmissions(db, lab.labId, ann))[0]).toMatchObject({ status: "running", queuePosition: null })
    expect((await listLabSubmissions(db, lab.labId, ben))[0].queuePosition).toBe(1)
  })

  it("is null for a run no longer queued", async () => {
    expect(await queuePosition(db, 9999)).toBeNull()
  })
})

describe("the Counted Lab Submission", () => {
  it("is the latest of three", async () => {
    const s1 = await submit(ann, 0)
    const s2 = await submit(ann, 1000)
    const s3 = await submit(ann, 2000)
    const list = await listLabSubmissions(db, lab.labId, ann)
    expect(list.map((s) => [s.id, s.counted])).toEqual([
      [s3, true],
      [s2, false],
      [s1, false],
    ])
    expect((await getLabSubmission(db, lab.labId, s2))?.counted).toBe(false)
    expect((await getLabSubmission(db, lab.labId, s3))?.counted).toBe(true)
  })

  it("is per Student", async () => {
    await submit(ann, 0)
    const b = await submit(ben, 1000)
    expect((await getLabSubmission(db, lab.labId, b))?.counted).toBe(true)
  })
})

describe("processNextRun — submission", () => {
  it("checks the submission's files on its Version and stores the result and logs", async () => {
    const id = await submit(ann, 0, "int main() { printf(\"x\"); }\n")
    const runner = fakeLabRunner({ "io:T1": { stdout: "one\n" } })
    expect(await processNextRun(db, runner, at(1000))).toMatchObject({ kind: "submission", outcome: "done" })
    const sent = runner.requests[0].files
    expect(Buffer.from(sent["lab.cpp"], "base64").toString()).toBe("int main() { printf(\"x\"); }\n")
    expect(sent["check.cpp"]).toBeDefined() // the overlay
    const s = await getLabSubmission(db, lab.labId, id)
    expect(s).toMatchObject({ status: "checked", checkedAt: at(1000).toISOString(), error: null })
    expect(s?.result?.steps.io).toMatchObject({ passed: 1, total: 3 })
    expect(s?.result?.hints).toContain("printf")
    expect(s?.autoTotal).toBe(s?.result?.auto_total)
    expect(s?.logs?.find((l) => l.id === "io:T1")?.stdout).toBe("one\n")
  })

  it("a superseded submission is never checked", async () => {
    await submit(ann, 0)
    const a2 = await submit(ann, 1000)
    const runner = fakeLabRunner()
    await processNextRun(db, runner, at(2000))
    expect(await processNextRun(db, runner, at(2000))).toBeNull()
    expect(runner.requests).toHaveLength(1)
    expect((await getLabSubmission(db, lab.labId, a2))?.status).toBe("checked")
  })

  it("the Runner refusing the job → the run errors and the submission notes why", async () => {
    const id = await submit(ann, 0)
    const refusing: LabRunner = {
      identity: async () => TEST_IDENTITY,
      run: async () => {
        throw new RunnerRejectedError("files too large")
      },
    }
    expect(await processNextRun(db, refusing, at(1000))).toMatchObject({ outcome: "error" })
    expect(await getLabSubmission(db, lab.labId, id)).toMatchObject({
      status: "error",
      result: null,
      error: "Runner ไม่รับงานนี้: files too large",
    })
  })

  it("another Lab's submission id reads as null", async () => {
    const id = await submit(ann, 0)
    expect(await getLabSubmission(db, lab.labId + 1, id)).toBeNull()
  })
})
