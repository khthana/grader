import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { NextRequest, type NextResponse } from "next/server"
import { GET as LAB } from "./route"
import { POST as UPLOAD } from "./versions/route"
import { PUT as SET_WINDOWS } from "./windows/route"
import { POST as SUBMIT } from "./submit/route"
import { GET as PAGE } from "./submissions/route"
import { GET as TABLE } from "./review/route"
import { GET as STUDENT } from "./review/[userId]/route"
import { PUT as SCORE } from "./submissions/[sid]/manual-scores/route"
import { courseFixture, setTestDb, sessionFor } from "@/lib/test-support/db"
import type { CourseFixture } from "@/lib/test-support/db"
import { updateCourse } from "@/lib/courses/repository"
import { assignRole, createUser } from "@/lib/users/repository"
import { createEnrollment } from "@/lib/enrollments/repository"
import { listLogs } from "@/lib/logs"
import { parseLabPack } from "@/lib/labs/pack"
import { createLab } from "@/lib/labs/repository"
import { processNextRun } from "@/lib/labs/queue"
import { RunnerRejectedError } from "@/lib/labs/runner"
import { fakeLabRunner, samplePackJson, samplePackZip, zipPack, TEST_IDENTITY } from "@/lib/test-support/lab"

type Handler = (req: NextRequest, ctx: { params: Promise<never> }) => Promise<NextResponse>

const HOUR = 3_600_000
const ago = (ms: number) => new Date(Date.now() - ms).toISOString()
const later = (ms: number) => new Date(Date.now() + ms).toISOString()

/** The sample pack with R5's manual part worth 3 instead of 2 (R2 unchanged). */
function packWithR5Of3(expected: Record<string, unknown> = { "steps.build.ok": true }): Uint8Array {
  const json = samplePackJson()
  const rubric = (json.rubric as Record<string, unknown>[]).map((r) => (r.id === "R5" ? { ...r, max: 3, manual: { points: 3 } } : r))
  return zipPack({
    "pack.json": { ...json, rubric, max_points: 11 },
    "overlay/check.cpp": "// the unit tests\n",
    "fixtures/01.cpp": "int main() {}\n",
    "fixtures/expected.json": { "01.cpp": expected },
  })
}

// A new Lab Version (#165): it becomes current only once its Fixtures pass, then
// every Counted Lab Submission is checked again on it (regrade, lowest priority);
// a manual score stays while its rubric item keeps its id and full marks.
describe("Lab Version → regrade + manual score history (#165)", () => {
  let f: CourseFixture
  let labId: number
  const ids: Record<string, number> = {}
  const ann = "ann@kmitl.ac.th"
  const ben = "ben@kmitl.ac.th"
  const cat = "cat@kmitl.ac.th"

  const ctx = (extra: Record<string, string> = {}) => ({
    params: Promise.resolve({
      code: f.course.code,
      year: String(f.course.year),
      semester: String(f.course.semester),
      lid: String(labId),
      ...extra,
    }) as Promise<never>,
  })
  const req = (email: string, init: { method?: string; body?: BodyInit } = {}) => {
    const r = new NextRequest("http://localhost/api/x", init)
    r.cookies.set("session", sessionFor(email))
    return r
  }
  async function call(handler: Handler, email: string, opts: { method?: string; body?: unknown; params?: Record<string, string> } = {}) {
    const res = await handler(
      req(email, { method: opts.method ?? "GET", body: opts.body === undefined ? undefined : JSON.stringify(opts.body) }),
      ctx(opts.params)
    )
    return { status: res.status, body: await res.json() }
  }
  async function upload(zip: Uint8Array, email = f.ins.email) {
    const form = new FormData()
    form.set("file", new File([zip as BlobPart], "lab.zip"))
    const res = await (UPLOAD as Handler)(req(email, { method: "POST", body: form }), ctx())
    return { status: res.status, body: await res.json() }
  }
  async function submit(email: string): Promise<number> {
    const form = new FormData()
    form.set("lab.cpp", new File(["int main() {}\n"], "lab.cpp"))
    const res = await (SUBMIT as Handler)(req(email, { method: "POST", body: form }), ctx())
    expect(res.status).toBe(201)
    return (await res.json()).submissions[0].id
  }
  const work = (runner = fakeLabRunner()) => processNextRun(f.db, runner, new Date())
  const lab = async () => (await call(LAB as Handler, f.ins.email)).body.lab
  const row = async (email: string) =>
    ((await call(TABLE as Handler, f.ins.email)).body.rows as { userId: number }[]).find((r) => r.userId === ids[email]) as Record<string, unknown>
  const studentPage = async (email: string) => (await call(STUDENT as Handler, f.ins.email, { params: { userId: String(ids[email]) } })).body

  async function enrol(email: string, idCode: string) {
    const u = await createUser(f.db, { email, name: email, idCode })
    await assignRole(f.db, u.id, "Student")
    await createEnrollment(f.db, {
      courseCode: f.course.code,
      courseYear: f.course.year,
      courseSemester: f.course.semester,
      userId: u.id,
      studyGroup: "1",
    })
    ids[email] = u.id
  }

  beforeEach(async () => {
    f = await courseFixture()
    setTestDb(f.db)
    await updateCourse(f.db, f.course, { nameTh: f.course.nameTh, nameEn: f.course.nameEn, language: "cpp" })
    await enrol(ann, "65010001")
    await enrol(ben, "65010002")
    await enrol(cat, "65010003")
    const parsed = parseLabPack(samplePackZip())
    if (!parsed.ok) throw new Error("pack")
    labId = (await createLab(f.db, f.course, { weekId: null, bundle: parsed, createdBy: f.ins.id })).labId
    await work() // Version 1's Fixtures
    const res = await call(SET_WINDOWS as Handler, f.ins.email, {
      method: "PUT",
      body: { windows: [{ groupKey: "1", opensAt: ago(HOUR), dueAt: later(HOUR), closesAt: later(2 * HOUR) }] },
    })
    expect(res.status).toBe(200)
  })
  afterEach(() => setTestDb(null))

  it("upload: managers only (TA, Student → 403); a broken pack → 400; another course's Lab → 404", async () => {
    expect((await upload(samplePackZip(), f.ta.email)).status).toBe(403)
    expect((await upload(samplePackZip(), ann)).status).toBe(403)
    const broken = await upload(zipPack({ "pack.json": { format: 1 } }))
    expect(broken.status).toBe(400)
    expect(broken.body.errors.length).toBeGreaterThan(0)
    const res = await (UPLOAD as Handler)(
      (() => {
        const form = new FormData()
        form.set("file", new File([samplePackZip() as BlobPart], "lab.zip"))
        return req(f.ins.email, { method: "POST", body: form })
      })(),
      ctx({ lid: "999999" })
    )
    expect(res.status).toBe(404)
    expect((await lab()).versions).toHaveLength(1)
  })

  it("a new Version whose Fixtures fail never becomes current: the old one keeps taking submissions, nothing is regraded", async () => {
    await submit(ann)
    await work()
    const up = await upload(samplePackZip({ "steps.io.passed": 3 }))
    expect(up.status).toBe(201)
    expect(up.body.lab.versions.map((v: { versionNo: number }) => v.versionNo)).toEqual([2, 1])
    const logs = await listLogs(f.db, { action: "lab.update", page: 1, pageSize: 1 })
    expect(logs.logs[0].detail).toMatch(/version 2/)

    expect((await work())?.kind).toBe("fixtures")
    const after = await lab()
    expect(after.versions[0]).toMatchObject({ versionNo: 2, fixturesStatus: "failed" })
    expect(after).toMatchObject({ versionNo: 1, fixturesStatus: "passed" })
    const v1 = after.versions[1].id

    await submit(ben) // still let in: the current Version (1) passed
    expect(await work()).toMatchObject({ kind: "submission" })
    expect(await work()).toBeNull() // no regrade
    expect((await studentPage(ben)).submissions[0].versionId).toBe(v1)
    expect((await studentPage(ann)).submissions[0].versionId).toBe(v1)
  })

  it("Fixtures pass: the Version becomes current, every Counted Lab Submission is regraded last; old results stand until then", async () => {
    const a = await submit(ann)
    await submit(ben)
    await work()
    await work()
    expect((await call(SCORE as Handler, f.ins.email, { method: "PUT", body: { scores: { R2: 1, R5: 2 } }, params: { sid: String(a) } })).status).toBe(200)
    const before = await row(ann)
    expect(before).toMatchObject({ status: "checked", state: "reviewed", manualTotal: 3 })

    expect((await upload(packWithR5Of3())).status).toBe(201)
    expect(await work()).toMatchObject({ kind: "fixtures", outcome: "done" })
    const current = await lab()
    expect(current).toMatchObject({ versionNo: 2, fixturesStatus: "passed" })
    const v2 = current.versions[0].id
    const log = (await listLogs(f.db, { action: "lab.update", page: 1, pageSize: 1 })).logs[0]
    expect(log.detail).toMatch(/version 2.*regrade 2/)

    // Queued, not yet run: the table and the Student's page show the old result.
    expect(await row(ann)).toMatchObject({ status: "checked", state: "reviewed", manualTotal: 3, autoTotal: before.autoTotal })
    const page = (await call(PAGE as Handler, ann)).body
    expect(page.submissions[0]).toMatchObject({ status: "checked" })

    // A submission sent now is checked first, on the new Version.
    await submit(cat)
    expect(await work()).toMatchObject({ kind: "submission" })
    expect((await studentPage(cat)).submissions[0].versionId).toBe(v2)
    expect(await work()).toMatchObject({ kind: "regrade", outcome: "done" })
    expect(await work()).toMatchObject({ kind: "regrade", outcome: "done" })
    expect(await work()).toBeNull()

    // R2 kept (same id, same full marks); R5's full marks changed → history, waiting again.
    const review = await studentPage(ann)
    expect(review.submissions[0].versionId).toBe(v2)
    expect(review.submission.staff.result.identity).toEqual(TEST_IDENTITY)
    expect(review.manual.scores).toEqual({ R2: 1 })
    expect(review.reviewed).toBe(false)
    expect(review.history).toEqual([
      expect.objectContaining({
        rubricId: "R5",
        points: 2,
        byName: f.ins.name,
        versionNo: 2,
        reason: "คะแนนเต็มส่วนผู้สอนเปลี่ยนจาก 2 เป็น 3",
      }),
    ])
    expect(await row(ann)).toMatchObject({ state: "pending", manualTotal: 1 })
    expect((await studentPage(ben)).submissions[0].versionId).toBe(v2)
  })

  it("the same rubric id and manual full marks: every manual score is kept", async () => {
    const a = await submit(ann)
    await work()
    await call(SCORE as Handler, f.ins.email, { method: "PUT", body: { scores: { R2: 0.5, R5: 2 } }, params: { sid: String(a) } })
    await upload(samplePackZip())
    await work() // Fixtures
    expect(await work()).toMatchObject({ kind: "regrade", outcome: "done" })
    const review = await studentPage(ann)
    expect(review.manual.scores).toEqual({ R2: 0.5, R5: 2 })
    expect(review.history).toEqual([])
    expect(review.reviewed).toBe(true)
  })

  it("a rubric item that loses its manual part: its score goes to history with the reason, the rest is kept", async () => {
    const a = await submit(ann)
    await work()
    await call(SCORE as Handler, f.ins.email, { method: "PUT", body: { scores: { R2: 1, R5: 2 } }, params: { sid: String(a) } })
    const json = samplePackJson()
    const rubric = (json.rubric as Record<string, unknown>[]).map((r) =>
      r.id === "R2" ? { id: "R2", label: "ผลถูก", max: 2, auto: { points: 2, all: ["io.pass(T1,T2,T3)"], mode: "ratio" } } : r
    )
    const zip = zipPack({
      "pack.json": { ...json, rubric, max_points: 9 },
      "overlay/check.cpp": "// the unit tests\n",
      "fixtures/01.cpp": "int main() {}\n",
      "fixtures/expected.json": { "01.cpp": { "steps.build.ok": true } },
    })
    expect((await upload(zip)).status).toBe(201)
    await work() // Fixtures
    expect(await work()).toMatchObject({ kind: "regrade", outcome: "done" })
    const review = await studentPage(ann)
    expect(review.manual.scores).toEqual({ R5: 2 })
    expect(review.history).toEqual([
      expect.objectContaining({ rubricId: "R2", points: 1, byName: f.ins.name, versionNo: 2, reason: "ข้อ R2 ไม่มีส่วนที่ผู้สอนให้คะแนนแล้ว" }),
    ])
  })

  it("a regrade the Runner refuses leaves the old result and Version in place", async () => {
    await submit(ann)
    await work()
    const v1 = (await lab()).versions[0].id
    await upload(samplePackZip())
    await work()
    const refusing = { identity: async () => TEST_IDENTITY, run: async () => Promise.reject(new RunnerRejectedError("bad")) }
    expect(await work(refusing as never)).toMatchObject({ kind: "regrade", outcome: "error" })
    expect(await row(ann)).toMatchObject({ status: "checked" })
    expect((await studentPage(ann)).submissions[0].versionId).toBe(v1)
  })
})
