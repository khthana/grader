import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { NextRequest, type NextResponse } from "next/server"
import { GET as LAB } from "./route"
import { PUT as SET_WINDOWS } from "./windows/route"
import { PUT as SET_EXTENSION } from "./extensions/[userId]/route"
import { POST as SUBMIT } from "./submit/route"
import { courseFixture, setTestDb, sessionFor } from "@/lib/test-support/db"
import type { CourseFixture } from "@/lib/test-support/db"
import { updateCourse } from "@/lib/courses/repository"
import { assignRole, createUser } from "@/lib/users/repository"
import { createEnrollment } from "@/lib/enrollments/repository"
import { parseLabPack } from "@/lib/labs/pack"
import { createLab } from "@/lib/labs/repository"
import { processNextRun } from "@/lib/labs/queue"
import { queueRechecks } from "@/lib/labs/recheck"
import { RunnerUnavailableError, type RunnerIdentity } from "@/lib/labs/runner"
import { fakeLabRunner, samplePackZip, TEST_IDENTITY } from "@/lib/test-support/lab"

type Handler = (req: NextRequest, ctx: { params: Promise<never> }) => Promise<NextResponse>

const HOUR = 3_600_000
const ago = (ms: number) => new Date(Date.now() - ms).toISOString()
const later = (ms: number) => new Date(Date.now() + ms).toISOString()
const UPGRADED: RunnerIdentity = { ...TEST_IDENTITY, compiler: "g++ (Ubuntu 14.2.0) 14.2.0", imageDigest: "ubuntu:24.04@sha256:new" }

// The Runner Identity changed (#166): the lab-worker re-checks each Lab's current
// Version's Fixtures once, first in the queue; Students keep submitting; a
// failed re-check stops new Lab Windows / Extensions from opening, not the open ones.
describe("Runner Identity changes → Fixtures re-checked (#166)", () => {
  let f: CourseFixture
  let labId: number
  let annId: number
  const ann = "ann@kmitl.ac.th"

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
  async function submit(): Promise<number> {
    const form = new FormData()
    form.set("lab.cpp", new File(["int main() {}\n"], "lab.cpp"))
    const res = await (SUBMIT as Handler)(req(ann, { method: "POST", body: form }), ctx())
    return res.status
  }
  const work = (runner = fakeLabRunner()) => processNextRun(f.db, runner, new Date())
  const lab = async () => (await call(LAB as Handler, f.ins.email)).body.lab
  const setWindow = (groupKey: string, opensAt: string | null) =>
    call(SET_WINDOWS as Handler, f.ins.email, {
      method: "PUT",
      body: { windows: [{ groupKey, opensAt, dueAt: later(HOUR), closesAt: later(2 * HOUR) }] },
    })
  const setExtension = () =>
    call(SET_EXTENSION as Handler, f.ins.email, {
      method: "PUT",
      body: { opensAt: "now", dueAt: later(HOUR), closesAt: later(2 * HOUR), reason: "ป่วย" },
      params: { userId: String(annId) },
    })
  const fixtureRuns = async () =>
    (await f.db.query(`SELECT id, status FROM lab_runs WHERE kind = 'fixtures' ORDER BY id`)).rows as { status: string }[]

  beforeEach(async () => {
    f = await courseFixture()
    setTestDb(f.db)
    await updateCourse(f.db, f.course, { nameTh: f.course.nameTh, nameEn: f.course.nameEn, language: "cpp" })
    const u = await createUser(f.db, { email: ann, name: "Ann", idCode: "65010001" })
    await assignRole(f.db, u.id, "Student")
    await createEnrollment(f.db, {
      courseCode: f.course.code,
      courseYear: f.course.year,
      courseSemester: f.course.semester,
      userId: u.id,
      studyGroup: "1",
    })
    annId = u.id
    // A second Student with no Group, so the ไม่ระบุกลุ่ม window exists to open.
    const bob = await createUser(f.db, { email: "bob@kmitl.ac.th", name: "Bob", idCode: "65010002" })
    await assignRole(f.db, bob.id, "Student")
    await createEnrollment(f.db, {
      courseCode: f.course.code,
      courseYear: f.course.year,
      courseSemester: f.course.semester,
      userId: bob.id,
    })
    const parsed = parseLabPack(samplePackZip())
    if (!parsed.ok) throw new Error("pack")
    labId = (await createLab(f.db, f.course, { weekId: null, bundle: parsed, createdBy: f.ins.id })).labId
    expect(await work()).toMatchObject({ kind: "fixtures", outcome: "done" }) // Version 1 passes on TEST_IDENTITY
    expect((await setWindow("1", ago(HOUR))).status).toBe(200)
  })
  afterEach(() => setTestDb(null))

  it("the same identity queues nothing", async () => {
    expect(await work()).toBeNull()
    expect(await fixtureRuns()).toHaveLength(1)
  })

  it("a new identity: one re-check, ahead of Students' work, once per change; passed → the new identity is stored", async () => {
    expect(await submit()).toBe(201)
    const upgraded = fakeLabRunner({}, { identity: UPGRADED })
    // The re-check is queued before the claim, and Fixtures go first.
    expect(await work(upgraded)).toMatchObject({ kind: "fixtures", outcome: "done" })
    expect(await work(upgraded)).toMatchObject({ kind: "submission", outcome: "done" })
    expect(await work(upgraded)).toBeNull() // not queued again
    expect(await fixtureRuns()).toHaveLength(2)

    const after = await lab()
    expect(after).toMatchObject({ fixturesStatus: "passed", recheckStatus: null })
    expect(after.versions[0]).toMatchObject({ identity: UPGRADED, recheck: null })
  })

  it("while the re-check waits, Students keep submitting and the Lab reads as re-checking", async () => {
    const upgraded = fakeLabRunner({}, { identity: UPGRADED })
    // Queue it without running it, to read the state in between.
    expect(await queueRechecks(f.db, UPGRADED, new Date())).toBe(1)
    expect(await queueRechecks(f.db, UPGRADED, new Date())).toBe(0)
    expect(await lab()).toMatchObject({ fixturesStatus: "passed", recheckStatus: "pending" })
    expect(await submit()).toBe(201)
    expect((await setWindow("", ago(HOUR))).status).toBe(200) // pending doesn't block opening
    expect(await work(upgraded)).toMatchObject({ kind: "fixtures" })
  })

  it("a failed re-check: a red warning with the mismatch, new windows / Extensions 409, the open window keeps taking work", async () => {
    // The new compiler breaks the build: every fixture's build step fails.
    const broken = fakeLabRunner({ build: { exit: 1, stderr: "error" } }, { identity: UPGRADED })
    expect(await work(broken)).toMatchObject({ kind: "fixtures", outcome: "done" })
    const after = await lab()
    expect(after).toMatchObject({ fixturesStatus: "passed", recheckStatus: "failed" })
    expect(after.versions[0].recheck).toMatchObject({ status: "failed", error: null })
    expect(after.versions[0].recheck.report.fixtures[0].mismatches).toContainEqual(
      expect.objectContaining({ key: "steps.build.ok", expected: true })
    )
    expect(after.versions[0].identity).toEqual(TEST_IDENTITY) // still the one it passed on

    const opening = await setWindow("", ago(HOUR))
    expect(opening.status).toBe(409)
    expect(opening.body).toMatchObject({ recheckStatus: "failed" })
    expect(opening.body.error).toMatch(/รุ่นเครื่องตรวจเปลี่ยน/)
    expect((await setExtension()).status).toBe(409)

    // The open window isn't closed, and still takes submissions; moving its close works.
    expect(await submit()).toBe(201)
    expect((await call(SET_WINDOWS as Handler, f.ins.email, {
      method: "PUT",
      body: { windows: [{ groupKey: "1", closesAt: later(3 * HOUR) }] },
    })).status).toBe(200)

    // Nothing queued again for the same identity.
    expect(await work(broken)).toMatchObject({ kind: "submission" })
    expect(await work(broken)).toBeNull()
  })

  it("the Runner going back to the identity the Version passed on checks it again — and clears the failure", async () => {
    const broken = fakeLabRunner({ build: { exit: 1 } }, { identity: UPGRADED })
    await work(broken)
    expect((await lab()).recheckStatus).toBe("failed")
    expect(await work()).toMatchObject({ kind: "fixtures", outcome: "done" })
    expect(await lab()).toMatchObject({ recheckStatus: null })
    expect((await setExtension()).status).toBe(200)
  })

  it("the Runner unreachable for /health: nothing is queued and the queue still runs", async () => {
    const down = {
      ...fakeLabRunner(),
      identity: async () => {
        throw new RunnerUnavailableError("ECONNREFUSED")
      },
    }
    expect(await submit()).toBe(201)
    expect(await work(down)).toMatchObject({ kind: "submission", outcome: "done" })
    expect(await fixtureRuns()).toHaveLength(1)
  })
})
