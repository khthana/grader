import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { NextRequest, type NextResponse } from "next/server"
import { PUT as SET_WINDOWS } from "./windows/route"
import { POST as SUBMIT } from "./submit/route"
import { GET as PAGE } from "./submissions/route"
import { GET as LIST } from "./extensions/route"
import { PUT as SET, DELETE as REMOVE } from "./extensions/[userId]/route"
import { GET as REVIEW } from "./review/route"
import { GET as READ_RELEASE } from "./release/route"
import { GET as LABS } from "../route"
import { courseFixture, setTestDb, sessionFor } from "@/lib/test-support/db"
import type { CourseFixture } from "@/lib/test-support/db"
import { updateCourse } from "@/lib/courses/repository"
import { assignRole, createUser } from "@/lib/users/repository"
import { createEnrollment } from "@/lib/enrollments/repository"
import { listLogs } from "@/lib/logs"
import { parseLabPack } from "@/lib/labs/pack"
import { createLab } from "@/lib/labs/repository"
import { processNextRun } from "@/lib/labs/queue"
import { fakeLabRunner, samplePackZip } from "@/lib/test-support/lab"

type Handler = (req: NextRequest, ctx: { params: Promise<never> }) => Promise<NextResponse>

const HOUR = 3_600_000
const ago = (ms: number) => new Date(Date.now() - ms).toISOString()
const later = (ms: number) => new Date(Date.now() + ms).toISOString()

// Lab Extensions (#164): a window for one Student, with a reason, that replaces
// their Group's for seeing the Lab, being let in and the late mark.
describe("Lab Extension (#164)", () => {
  let f: CourseFixture
  let labId: number
  const ids: Record<string, number> = {}
  const ann = "ann@kmitl.ac.th"
  const ben = "ben@kmitl.ac.th"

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
  async function submit(email: string) {
    const form = new FormData()
    form.set("lab.cpp", new File(["int main() {}\n"], "lab.cpp"))
    const res = await (SUBMIT as Handler)(req(email, { method: "POST", body: form }), ctx())
    return { status: res.status, body: await res.json() }
  }
  const setWindow = (w: { opensAt: string | null; dueAt: string | null; closesAt: string | null }) =>
    call(SET_WINDOWS as Handler, f.ins.email, { method: "PUT", body: { windows: [{ groupKey: "1", ...w }] } })
  const extend = (email: string, body: unknown, actor = f.ins.email) =>
    call(SET as Handler, actor, { method: "PUT", body, params: { userId: String(ids[email]) } })
  const labsOf = async (email: string) => (await call(LABS as Handler, email)).body.labs as { id: number; state: string }[]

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
    await processNextRun(f.db, fakeLabRunner(), new Date()) // the Fixtures run
  })
  afterEach(() => setTestDb(null))

  it("TA → 403, Student → 404; a Student not on the roster → 404; a bad body → 400 and nothing saved", async () => {
    const body = { opensAt: "now", closesAt: later(HOUR), reason: "ลาป่วย" }
    for (const [handler, opts] of [
      [LIST, {}],
      [SET, { method: "PUT", body, params: { userId: String(ids[ann]) } }],
      [REMOVE, { method: "DELETE", params: { userId: String(ids[ann]) } }],
    ] as [Handler, { method?: string; body?: unknown; params?: Record<string, string> }][]) {
      expect((await call(handler, f.ta.email, opts)).status).toBe(403)
      expect((await call(handler, ann, opts)).status).toBe(404)
    }
    expect((await call(SET as Handler, f.ins.email, { method: "PUT", body, params: { userId: String(f.ta.id) } })).status).toBe(404)
    expect((await extend(ann, { ...body, reason: " " })).status).toBe(400)
    expect((await call(LIST as Handler, f.ins.email)).body.extensions).toEqual([])
  })

  it("after the Group's Close Date but before the Extension's: the Student sees the Lab and submits; late after its Due Date", async () => {
    await setWindow({ opensAt: ago(5 * HOUR), dueAt: ago(3 * HOUR), closesAt: ago(HOUR) })
    expect((await submit(ann)).status).toBe(403)

    const set = await extend(ann, { opensAt: ago(2 * HOUR), dueAt: ago(HOUR / 2), closesAt: later(HOUR), reason: "ลาป่วยวันพุธ" })
    expect(set.status).toBe(200)
    expect(set.body.extensions).toEqual([
      expect.objectContaining({ userId: ids[ann], reason: "ลาป่วยวันพุธ", state: "late", idCode: "65010001" }),
    ])

    const late = await submit(ann)
    expect(late.status).toBe(201)
    expect(late.body.submissions[0].isLate).toBe(true)
    expect((await submit(ben)).status).toBe(403) // the Group's window still rules ben

    const logs = await listLogs(f.db, { action: "lab.extension", page: 1, pageSize: 1 })
    expect(logs.logs[0].detail).toMatch(/ขยายเวลา 65010001: .*เหตุผล: ลาป่วยวันพุธ/)
  })

  it("an Extension opening after the Group's: the Lab is hidden from that Student until it opens", async () => {
    await setWindow({ opensAt: ago(HOUR), dueAt: later(HOUR), closesAt: later(2 * HOUR) })
    expect((await extend(ann, { opensAt: later(24 * HOUR), closesAt: later(48 * HOUR), reason: "ย้ายไปกลุ่มวันพฤหัส" })).status).toBe(200)
    expect(await labsOf(ann)).toEqual([])
    expect((await call(PAGE as Handler, ann)).status).toBe(404)
    expect((await submit(ann)).status).toBe(403)
    expect((await labsOf(ben)).map((l) => l.id)).toEqual([labId])
  })

  it("an Extension opening before the Group's: that Student alone sees it and submits on time", async () => {
    await setWindow({ opensAt: later(24 * HOUR), dueAt: later(30 * HOUR), closesAt: later(40 * HOUR) })
    expect((await extend(ann, { opensAt: "now", dueAt: later(HOUR), closesAt: later(2 * HOUR), reason: "ไปแข่งขัน" })).status).toBe(200)
    expect((await labsOf(ann)).map((l) => [l.id, l.state])).toEqual([[labId, "open"]])
    const sub = await submit(ann)
    expect(sub.status).toBe(201)
    expect(sub.body.submissions[0].isLate).toBe(false)
    expect(await labsOf(ben)).toEqual([])
  })

  it("removing it puts the Group's window back; logged", async () => {
    await setWindow({ opensAt: ago(5 * HOUR), dueAt: ago(3 * HOUR), closesAt: ago(HOUR) })
    await extend(ann, { opensAt: "now", closesAt: later(HOUR), reason: "ลาป่วย" })
    const removed = await call(REMOVE as Handler, f.ins.email, { method: "DELETE", params: { userId: String(ids[ann]) } })
    expect(removed.status).toBe(200)
    expect(removed.body.extensions).toEqual([])
    expect((await submit(ann)).status).toBe(403)
    expect((await call(REMOVE as Handler, f.ins.email, { method: "DELETE", params: { userId: String(ids[ann]) } })).status).toBe(404)
    const logs = await listLogs(f.db, { action: "lab.extension", page: 1, pageSize: 1 })
    expect(logs.logs[0].detail).toMatch(/ยกเลิกการขยายเวลา 65010001/)
  })

  it("opening one on a Version whose Fixtures haven't passed → 409; the review table and release warnings show it", async () => {
    await f.db.query(`UPDATE lab_versions SET fixtures_status = 'failed' WHERE lab_id = $1`, [labId])
    const refused = await extend(ann, { opensAt: "now", closesAt: later(HOUR), reason: "ลาป่วย" })
    expect(refused.status).toBe(409)
    await f.db.query(`UPDATE lab_versions SET fixtures_status = 'passed' WHERE lab_id = $1`, [labId])

    expect((await extend(ann, { opensAt: "now", closesAt: later(HOUR), reason: "ลาป่วย" })).status).toBe(200)
    const review = await call(REVIEW as Handler, f.ins.email)
    const rows = review.body.rows as { userId: number; extended: boolean }[]
    expect(rows.find((r) => r.userId === ids[ann])?.extended).toBe(true)
    expect(rows.find((r) => r.userId === ids[ben])?.extended).toBe(false)
    expect((await call(READ_RELEASE as Handler, f.ins.email)).body.warnings).toContain("ขยายเวลาส่งให้ 1 คน ที่ยังไม่ปิด")
  })
})
