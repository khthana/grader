// Reset (ล้างการทดสอบ) a Lab (#207): Lab Windows unscheduled, Lab Extensions
// gone, every Lab Submission deleted with its runs, manual scores and history.
// The Lab, its Versions and their Fixtures results stay. Refused while released.
import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { NextRequest, type NextResponse } from "next/server"
import { GET as SUMMARY, POST as RESET } from "./[lid]/reset/route"
import { PUT as SET_WINDOWS } from "./[lid]/windows/route"
import { POST as SUBMIT } from "./[lid]/submit/route"
import { courseFixture, setTestDb, sessionFor, type CourseFixture } from "@/lib/test-support/db"
import { updateCourse } from "@/lib/courses/repository"
import { assignRole, createUser } from "@/lib/users/repository"
import { createEnrollment } from "@/lib/enrollments/repository"
import { listLogs } from "@/lib/logs"
import { parseLabPack } from "@/lib/labs/pack"
import { createLab, setLabReleased } from "@/lib/labs/repository"
import { saveLabExtension } from "@/lib/labs/extensions"
import { processNextRun } from "@/lib/labs/queue"
import type { LabRunner } from "@/lib/labs/runner"
import { fakeLabRunner, samplePackZip } from "@/lib/test-support/lab"

type Handler = (req: NextRequest, ctx: { params: Promise<never> }) => Promise<NextResponse>

const HOUR = 3_600_000
const ago = (ms: number) => new Date(Date.now() - ms).toISOString()
const later = (ms: number) => new Date(Date.now() + ms).toISOString()
const TITLE = "Lab ตัวอย่าง"
const CLEAN = "#include <string>\nstd::string s;\nint main() {}\n// ใช้ string เก็บชื่อ\n"

describe("Reset a Lab (#207)", () => {
  let f: CourseFixture
  let labId: number
  const ids: Record<string, number> = {}
  const ann = "ann@kmitl.ac.th"
  const ben = "ben@kmitl.ac.th"

  const ctx = () => ({
    params: Promise.resolve({
      code: f.course.code,
      year: String(f.course.year),
      semester: String(f.course.semester),
      lid: String(labId),
    }) as Promise<never>,
  })
  const req = (email: string, init: { method?: string; body?: BodyInit } = {}) => {
    const r = new NextRequest("http://localhost/api/x", init)
    r.cookies.set("session", sessionFor(email))
    return r
  }
  async function call(handler: Handler, email: string, method = "GET", body?: unknown) {
    const res = await handler(req(email, { method, body: body === undefined ? undefined : JSON.stringify(body) }), ctx())
    return { status: res.status, body: await res.json() }
  }
  const reset = (body: unknown = {}, email = f.ins.email) => call(RESET as Handler, email, "POST", body)
  const summary = (email = f.ins.email) => call(SUMMARY as Handler, email)
  async function submit(email: string): Promise<number> {
    const form = new FormData()
    form.set("lab.cpp", new File([CLEAN], "lab.cpp"))
    const res = await (SUBMIT as Handler)(req(email, { method: "POST", body: form }), ctx())
    expect(res.status).toBe(201)
    return (await res.json()).submissions[0].id
  }
  const check = (runner: LabRunner = fakeLabRunner()) => processNextRun(f.db, runner, new Date())
  const count = async (sql: string) => Number((await f.db.query(`SELECT COUNT(*)::int AS n FROM ${sql}`, [labId])).rows[0].n)
  const submissions = () => count("lab_submissions WHERE lab_id = $1::int")
  const ofSubmissions = "submission_id IN (SELECT id FROM lab_submissions WHERE lab_id = $1::int)"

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
    const parsed = parseLabPack(samplePackZip())
    if (!parsed.ok) throw new Error("pack")
    labId = (await createLab(f.db, f.course, { weekId: null, bundle: parsed, createdBy: f.ins.id })).labId
    await check() // the Fixtures run
    const windows = { windows: [{ groupKey: "1", opensAt: ago(HOUR), dueAt: later(HOUR), closesAt: later(2 * HOUR) }] }
    expect((await call(SET_WINDOWS as Handler, f.ins.email, "PUT", windows)).status).toBe(200)
  })
  afterEach(() => setTestDb(null))

  it("with nobody's submission: a plain reset — windows and Extensions gone, the Versions and Fixtures result kept", async () => {
    const now = new Date()
    await saveLabExtension(f.db, labId, ids[ben], { opensAt: now, dueAt: null, closesAt: new Date(now.getTime() + HOUR), reason: "ป่วย" }, f.ins.id)
    expect(await summary()).toMatchObject({ status: 200, body: { title: TITLE, released: false, students: [] } })
    expect((await reset()).status).toBe(200)
    expect(await count("lab_windows WHERE lab_id = $1::int")).toBe(0)
    expect(await count("lab_extensions WHERE lab_id = $1::int")).toBe(0)
    expect(await count("lab_versions WHERE lab_id = $1::int AND fixtures_status = 'passed'")).toBe(1)
    expect(await count("lab_runs WHERE kind = 'fixtures' AND lab_version_id IN (SELECT id FROM lab_versions WHERE lab_id = $1::int)")).toBe(1)
  })

  describe("once Students have submitted", () => {
    beforeEach(async () => {
      const sid = await submit(ann)
      await check() // ann's checked
      await submit(ann) // ann again — still queued
      await submit(ben) // ben's queued
      await f.db.query(
        `INSERT INTO lab_manual_scores (submission_id, rubric_id, points, graded_by, graded_at) VALUES ($1, 'R2', 1, $2, now())`,
        [sid, f.ins.id]
      )
      await f.db.query(
        `INSERT INTO lab_manual_score_history (submission_id, rubric_id, points, graded_at, version_no, reason, moved_at)
         VALUES ($1, 'R5', 2, now(), 1, 'test', now())`,
        [sid]
      )
    })

    it("the summary names each Student once", async () => {
      expect((await summary()).body.students).toEqual([ann, ben])
    })

    it("no title, or a wrong one → 409 with the names, nothing deleted", async () => {
      for (const body of [{}, { confirmTitle: "Lab" }]) {
        const res = await reset(body)
        expect(res.status).toBe(409)
        expect(res.body.students).toHaveLength(2)
      }
      expect(await submissions()).toBe(3)
    })

    it("the title typed → every submission deleted with its runs, manual scores and history", async () => {
      expect((await reset({ confirmTitle: TITLE })).status).toBe(200)
      expect(await submissions()).toBe(0)
      expect(await count("lab_runs WHERE kind <> 'fixtures' AND lab_version_id IN (SELECT id FROM lab_versions WHERE lab_id = $1::int)")).toBe(0)
      expect(await count(`lab_manual_scores WHERE ${ofSubmissions}`)).toBe(0)
      expect(await count(`lab_manual_score_history WHERE ${ofSubmissions}`)).toBe(0)
      expect(await count("lab_windows WHERE lab_id = $1::int")).toBe(0)
      expect(await count("lab_versions WHERE lab_id = $1::int AND fixtures_status = 'passed'")).toBe(1)
      // Nothing left for the lab-worker.
      expect(await check()).toBeNull()
    })

    it("is logged naming the Students whose work was deleted", async () => {
      await reset({ confirmTitle: TITLE })
      const { logs } = await listLogs(f.db, { action: "lab.reset", page: 1, pageSize: 1 })
      expect(logs[0].detail).toContain(ann)
      expect(logs[0].detail).toContain(ben)
      expect(logs[0].targetId).toBe(labId)
    })

    it("refused while results are released — 409, nothing deleted", async () => {
      await setLabReleased(f.db, f.course, labId, new Date())
      expect((await summary()).body.released).toBe(true)
      expect((await reset({ confirmTitle: TITLE })).status).toBe(409)
      expect(await submissions()).toBe(3)
      expect(await count("lab_windows WHERE lab_id = $1::int")).toBe(1)
    })
  })

  it("a run the lab-worker is in the middle of when the reset lands resurrects nothing", async () => {
    await submit(ann)
    const inner = fakeLabRunner()
    const runner: LabRunner = {
      identity: () => inner.identity(),
      async run(request) {
        expect((await reset({ confirmTitle: TITLE })).status).toBe(200) // lands while the Runner works
        return inner.run(request)
      },
    }
    await check(runner)
    expect(await submissions()).toBe(0)
    expect(await count("lab_runs WHERE kind <> 'fixtures' AND lab_version_id IN (SELECT id FROM lab_versions WHERE lab_id = $1::int)")).toBe(0)
  })

  it("someone submits after a summary that listed nobody → the plain confirm gets 409 with their name", async () => {
    expect((await summary()).body.students).toEqual([])
    await submit(ann)
    const res = await reset({})
    expect(res.status).toBe(409)
    expect(res.body.students).toEqual([ann])
  })

  it("a TA (not a manager) can neither read nor reset — 403", async () => {
    expect((await summary(f.ta.email)).status).toBe(403)
    expect((await reset({}, f.ta.email)).status).toBe(403)
    expect(await count("lab_windows WHERE lab_id = $1::int")).toBe(1)
  })
})
