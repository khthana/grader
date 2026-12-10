import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { NextRequest, type NextResponse } from "next/server"
import { PUT as SET_WINDOWS } from "./windows/route"
import { POST as SUBMIT } from "./submit/route"
import { GET as ONE } from "./submissions/[sid]/route"
import { PUT as SCORE } from "./submissions/[sid]/manual-scores/route"
import { GET as READ_RELEASE, PUT as RELEASE } from "./release/route"
import { GET as CSV } from "./results.csv/route"
import { GET as GRADEBOOK } from "../../gradebook/route"
import { courseFixture, setDisabledFeatures, setTestDb, sessionFor } from "@/lib/test-support/db"
import type { CourseFixture } from "@/lib/test-support/db"
import { updateCourse } from "@/lib/courses/repository"
import { assignRole, createUser } from "@/lib/users/repository"
import { createEnrollment } from "@/lib/enrollments/repository"
import { listLogs } from "@/lib/logs"
import { parseLabPack } from "@/lib/labs/pack"
import { createLab } from "@/lib/labs/repository"
import { processNextRun } from "@/lib/labs/queue"
import { loadLabSection } from "@/lib/labs/scores-loader"
import { fakeLabRunner, samplePackZip } from "@/lib/test-support/lab"

type Handler = (req: NextRequest, ctx: { params: Promise<never> }) => Promise<NextResponse>

const HOUR = 3_600_000
const ago = (ms: number) => new Date(Date.now() - ms).toISOString()
const later = (ms: number) => new Date(Date.now() + ms).toISOString()

// Result Release, the Lab section of the Gradebook / Scorebook and the results
// CSV (#163). The sample pack: max 10, manual items R2 (1) and R5 (2).
describe("Lab Result Release + Gradebook + CSV (#163)", () => {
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
    const type = res.headers.get("content-type") ?? ""
    return { status: res.status, body: type.includes("json") ? await res.json() : await res.text(), headers: res.headers }
  }
  async function submit(email: string, text: string): Promise<number> {
    const form = new FormData()
    form.set("lab.cpp", new File([text], "lab.cpp"))
    const res = await (SUBMIT as Handler)(req(email, { method: "POST", body: form }), ctx())
    expect(res.status).toBe(201)
    return (await res.json()).submissions[0].id
  }
  const check = () => processNextRun(f.db, fakeLabRunner(), new Date())
  const release = (released: unknown, email = f.ins.email) => call(RELEASE as Handler, email, { method: "PUT", body: { released } })
  const releasedAt = async () =>
    (await f.db.query(`SELECT released_at FROM labs WHERE id = $1`, [labId])).rows[0].released_at as Date | null
  const setWindow = (w: { opensAt: string; dueAt: string; closesAt: string }) =>
    call(SET_WINDOWS as Handler, f.ins.email, { method: "PUT", body: { windows: [{ groupKey: "1", ...w }] } })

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

  const CLEAN = "#include <string>\nstd::string s;\nint main() {}\n// ใช้ string เก็บชื่อ\n"

  beforeEach(async () => {
    f = await courseFixture()
    setTestDb(f.db)
    await updateCourse(f.db, f.course, {
      nameTh: f.course.nameTh,
      nameEn: f.course.nameEn,
      language: "cpp",
      labCategory: { scaleTo: 20, dropLowest: 0 },
    })
    await enrol(ann, "65010001")
    await enrol(ben, "65010002")
    const parsed = parseLabPack(samplePackZip())
    if (!parsed.ok) throw new Error("pack")
    labId = (await createLab(f.db, f.course, { weekId: null, bundle: parsed, createdBy: f.ins.id })).labId
    await check() // the Fixtures run
    expect((await setWindow({ opensAt: ago(HOUR), dueAt: later(HOUR), closesAt: later(2 * HOUR) })).status).toBe(200)
  })
  afterEach(() => setTestDb(null))

  it("TA → 403, Student → 404 on release and the CSV; a bad body → 400", async () => {
    for (const [handler, opts] of [
      [READ_RELEASE, {}],
      [RELEASE, { method: "PUT", body: { released: true } }],
      [CSV, {}],
    ] as [Handler, { method?: string; body?: unknown }][]) {
      expect((await call(handler, f.ta.email, opts)).status).toBe(403)
      expect((await call(handler, ann, opts)).status).toBe(404)
    }
    expect((await release("yes")).status).toBe(400)
    expect(await releasedAt()).toBeNull()
  })

  it("release warns about an open window and work waiting for review; re-release keeps the first time; logged", async () => {
    const sid = await submit(ann, CLEAN)
    await check()
    const before = await call(READ_RELEASE as Handler, f.ins.email)
    expect(before.body).toEqual({
      releasedAt: null,
      warnings: ["กลุ่ม 1 ยังเปิดรับงานอยู่", "ยังมีงานที่รอตรวจ 1 คน"],
    })

    const first = await release(true)
    expect(first.status).toBe(200)
    const at = await releasedAt()
    expect(at).not.toBeNull()
    const log = (await listLogs(f.db, { page: 1, pageSize: 1 })).logs[0]
    expect(log).toMatchObject({ action: "lab.release", targetId: labId })
    expect(log.detail).toContain("ประกาศผล (คำเตือน: กลุ่ม 1 ยังเปิดรับงานอยู่, ยังมีงานที่รอตรวจ 1 คน)")

    // Releasing again: same time, nothing logged.
    await release(true)
    expect((await releasedAt())!.getTime()).toBe(at!.getTime())
    expect((await listLogs(f.db, { page: 1, pageSize: 5 })).logs.filter((l) => l.action === "lab.release")).toHaveLength(1)

    // Reviewed + window closed → nothing to warn about.
    await call(SCORE as Handler, f.ins.email, { method: "PUT", body: { scores: { R2: 1, R5: 2 } }, params: { sid: String(sid) } })
    await setWindow({ opensAt: ago(3 * HOUR), dueAt: ago(2 * HOUR), closesAt: ago(HOUR) })
    expect((await call(READ_RELEASE as Handler, f.ins.email)).body.warnings).toEqual([])

    const off = await release(false)
    expect(off.body.releasedAt).toBeNull()
    expect(await releasedAt()).toBeNull()
    expect((await listLogs(f.db, { page: 1, pageSize: 1 })).logs[0].detail).toContain("ยกเลิกประกาศผล")
  })

  it("the Student View: waiting before release, points per item + comment after, waiting again when taken back", async () => {
    const sid = await submit(ann, CLEAN)
    await check()
    await call(SCORE as Handler, f.ins.email, {
      method: "PUT",
      body: { scores: { R2: 0.5, R5: 2 }, comment: "ดีมาก" },
      params: { sid: String(sid) },
    })
    const mine = () => call(ONE as Handler, ann, { params: { sid: String(sid) } })

    const before = await mine()
    expect(before.body.submission.manual).toEqual({ released: false })
    expect(JSON.stringify(before.body)).not.toContain("ดีมาก")

    await release(true)
    const after = (await mine()).body.submission
    expect(after.manual).toMatchObject({
      released: true,
      items: [
        { id: "R2", points: 1, earned: 0.5 },
        { id: "R5", points: 2, earned: 2 },
      ],
      comment: "ดีมาก",
      total: after.result.autoTotal + 2.5,
    })
    expect(JSON.stringify(after)).not.toMatch(/graded_by|"given"/)

    await release(false)
    expect((await mine()).body.submission.manual).toEqual({ released: false })
  })

  it("the Gradebook: a Lab column only once released (managers only), the Lab Category Score", async () => {
    const sid = await submit(ann, CLEAN)
    await check()
    await call(SCORE as Handler, f.ins.email, { method: "PUT", body: { scores: { R2: 1 } }, params: { sid: String(sid) } })
    const gradebook = async (email = f.ins.email) =>
      (await call(GRADEBOOK as Handler, email, { params: {} })).body as { lab: { quizzes: unknown[]; students: Record<string, unknown>[] } | null }

    // Unreleased: not in it.
    expect((await gradebook()).lab).toMatchObject({ quizzes: [], settings: { scaleTo: 20, dropLowest: 0 } })

    await release(true)
    const { lab } = await gradebook()
    expect(lab!.quizzes).toEqual([{ id: labId, title: expect.any(String), weekNo: null, max: 10 }])
    const rows = Object.fromEntries(lab!.students.map((s) => [s.userId as number, s]))
    const auto = (await call(ONE as Handler, ann, { params: { sid: String(sid) } })).body.submission.result.autoTotal
    const earned = auto + 1
    expect(rows[ids[ann]]).toMatchObject({ scores: { [labId]: earned }, pending: { [labId]: 1 }, category: (earned / 10) * 20 })
    // ben hasn't submitted: blank, 0.
    expect(rows[ids[ben]]).toMatchObject({ scores: { [labId]: null }, pending: { [labId]: 0 }, category: 0 })

    // A TA reads the Gradebook, never the Lab section; Labs off → null.
    expect((await gradebook(f.ta.email)).lab).toBeNull()
    await setDisabledFeatures(f.db, f.course, ["lab"])
    expect((await gradebook()).lab).toBeNull()
  })

  it("the Scorebook: a Student's own row only", async () => {
    await submit(ann, CLEAN)
    await check()
    await release(true)
    const course = { ...f.course, labCategory: { scaleTo: 20, dropLowest: 0 } }
    const section = await loadLabSection(f.db, course, { userId: ids[ben] })
    expect(section.students.map((s) => s.userId)).toEqual([ids[ben]])
    expect(section.quizzes).toHaveLength(1)
  })

  it("the CSV: a row per Student, per-item points, totals, state and comment — before release too", async () => {
    const sid = await submit(ann, CLEAN)
    await check()
    await call(SCORE as Handler, f.ins.email, {
      method: "PUT",
      body: { scores: { R2: 1, R5: 2 }, comment: 'ดี, "มาก"' },
      params: { sid: String(sid) },
    })
    const res = await (CSV as Handler)(req(f.ins.email), ctx())
    expect(res.status).toBe(200)
    expect(res.headers.get("content-type")).toBe("text/csv; charset=utf-8")
    expect(res.headers.get("content-disposition")).toContain("attachment")
    // Read the bytes: Response.text() drops the BOM Excel needs.
    const bytes = new Uint8Array(await res.arrayBuffer())
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf])
    const [header, a, b] = new TextDecoder().decode(bytes).trim().split("\r\n")
    expect(header).toContain("R1 compile ไม่มี warning (/2)")
    expect(header.split(",").slice(-7)).toEqual(["อัตโนมัติ", "ผู้สอน", "หักคะแนน", "รวม", "เต็ม", "สถานะ", "คอมเมนต์"])
    expect(a).toContain("65010001")
    expect(a).toContain("ตรวจแล้ว")
    expect(a.endsWith('"ดี, ""มาก"""')).toBe(true)
    expect(b).toContain("65010002")
    expect(b).toContain("ยังไม่ส่ง")
  })
})
