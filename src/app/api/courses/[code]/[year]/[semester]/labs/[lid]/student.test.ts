import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { NextRequest, type NextResponse } from "next/server"
import { createHash } from "node:crypto"
import { GET as LIST } from "../route"
import { GET as WINDOWS, PUT as SET_WINDOWS } from "./windows/route"
import { POST as SUBMIT } from "./submit/route"
import { GET as MINE } from "./submissions/route"
import { GET as ONE } from "./submissions/[sid]/route"
import { GET as SOURCE } from "./submissions/[sid]/source/[file]/route"
import { courseFixture, setTestDb, setDisabledFeatures, sessionFor } from "@/lib/test-support/db"
import type { CourseFixture } from "@/lib/test-support/db"
import { updateCourse } from "@/lib/courses/repository"
import { assignRole, createUser } from "@/lib/users/repository"
import { createEnrollment } from "@/lib/enrollments/repository"
import { listWeeks } from "@/lib/weeks/repository"
import { listLogs } from "@/lib/logs"
import { parseLabPack } from "@/lib/labs/pack"
import { createLab } from "@/lib/labs/repository"
import { processNextRun } from "@/lib/labs/queue"
import { claimNextRun } from "@/lib/labs/runs"
import { fakeLabRunner, samplePackZip, type RunnerScript } from "@/lib/test-support/lab"

type Handler = (req: NextRequest, ctx: { params: Promise<never> }) => Promise<NextResponse>

const HOUR = 3_600_000
const ago = (ms: number) => new Date(Date.now() - ms).toISOString()
const later = (ms: number) => new Date(Date.now() + ms).toISOString()

describe("Lab Windows, Lab Submissions and the Student result (#161)", () => {
  let f: CourseFixture
  let labId: number
  const ann = "ann@kmitl.ac.th" // group 1
  const ben = "ben@kmitl.ac.th" // group 1
  const cat = "cat@kmitl.ac.th" // no group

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
  /** Upload `{ field: bytes | text }` as the multipart submit (field = the pack's file name). */
  async function submit(email: string, files: Record<string, string | Uint8Array> = { "lab.cpp": "int main() {}\n" }, uploadName?: string) {
    const form = new FormData()
    for (const [field, content] of Object.entries(files)) {
      form.set(field, new File([content as BlobPart], uploadName ?? field))
    }
    const res = await (SUBMIT as Handler)(req(email, { method: "POST", body: form }), ctx())
    return { status: res.status, body: await res.json() }
  }
  const setWindow = (groupKey: string, w: Record<string, string | null>) =>
    call(SET_WINDOWS as Handler, f.ins.email, { method: "PUT", body: { windows: [{ groupKey, ...w }] } })
  const openFor = (groupKey: string, w: Record<string, string | null> = {}) =>
    setWindow(groupKey, { opensAt: ago(HOUR), dueAt: later(HOUR), closesAt: later(2 * HOUR), ...w })
  const passFixtures = () => processNextRun(f.db, fakeLabRunner(), new Date())
  const lastLog = async () => (await listLogs(f.db, { page: 1, pageSize: 1 })).logs[0]

  async function enrol(email: string, studyGroup: string | null) {
    const u = await createUser(f.db, { email, name: email })
    await assignRole(f.db, u.id, "Student")
    await createEnrollment(f.db, {
      courseCode: f.course.code,
      courseYear: f.course.year,
      courseSemester: f.course.semester,
      userId: u.id,
      studyGroup,
    })
  }

  beforeEach(async () => {
    f = await courseFixture()
    setTestDb(f.db)
    await updateCourse(f.db, f.course, { nameTh: f.course.nameTh, nameEn: f.course.nameEn, language: "cpp" })
    await enrol(ann, "1")
    await enrol(ben, "1")
    await enrol(cat, null)
    const parsed = parseLabPack(samplePackZip())
    if (!parsed.ok) throw new Error("pack")
    const [w1] = await listWeeks(f.db, f.course) // an unreleased Week — a label only
    labId = (await createLab(f.db, f.course, { weekId: w1.id, bundle: parsed, createdBy: f.ins.id })).labId
  })
  afterEach(() => setTestDb(null))

  describe("Lab Windows", () => {
    it("one row per Group, ไม่ระบุกลุ่ม last", async () => {
      const res = await call(WINDOWS as Handler, f.ins.email)
      expect(res.status).toBe(200)
      expect(res.body.groups.map((g: { groupKey: string; label: string; state: string }) => [g.groupKey, g.label, g.state])).toEqual([
        ["1", "กลุ่ม 1", "not-open"],
        ["", "ไม่ระบุกลุ่ม", "not-open"],
      ])
    })

    it("opening on a Version whose Fixtures haven't passed → 409; once passed → saved and logged lab.window", async () => {
      expect((await openFor("1")).status).toBe(409)
      await passFixtures()
      const res = await openFor("1")
      expect(res.status).toBe(200)
      expect(res.body.groups[0]).toMatchObject({ groupKey: "1", state: "open" })
      const log = await lastLog()
      expect(log).toMatchObject({ action: "lab.window", targetId: labId })
      expect(log?.detail).toMatch(/^กลุ่ม 1: เปิด \d{1,2} \S+ \d{2} \d{2}:\d{2} กำหนดส่ง \d{1,2} \S+ \d{2} \d{2}:\d{2} ปิด \d{1,2} \S+ \d{2} \d{2}:\d{2}$/)
      await setWindow("1", { dueAt: null })
      expect((await lastLog())?.detail).toBe("กลุ่ม 1: กำหนดส่ง ล้าง")
    })

    it("a Version that failed its Fixtures can't open one either", async () => {
      await f.db.query("UPDATE lab_versions SET fixtures_status = 'failed'")
      expect((await openFor("1")).status).toBe(409)
    })

    it("a bad change → 400; TA and Students → 403", async () => {
      await passFixtures()
      expect((await setWindow("9", { opensAt: "now" })).status).toBe(400)
      expect((await setWindow("1", { opensAt: later(HOUR), dueAt: ago(HOUR) })).status).toBe(400)
      for (const email of [f.ta.email, ann]) {
        expect((await call(WINDOWS as Handler, email)).status).toBe(403)
        expect((await call(SET_WINDOWS as Handler, email, { method: "PUT", body: { windows: [] } })).status).toBe(403)
      }
    })
  })

  describe("what a Student sees", () => {
    beforeEach(passFixtures)

    it("nothing before their Group's window opens; then the Lab, whatever its Week's release", async () => {
      expect((await call(LIST as Handler, ann)).body.labs).toEqual([])
      expect((await call(MINE as Handler, ann)).status).toBe(404)
      await setWindow("1", { opensAt: later(HOUR) })
      expect((await call(LIST as Handler, ann)).body.labs).toEqual([])

      await openFor("1")
      const list = (await call(LIST as Handler, ann)).body.labs
      expect(list).toEqual([
        expect.objectContaining({ id: labId, title: "Lab ตัวอย่าง", weekNo: 1, state: "open", submitted: false, autoTotal: null }),
      ])
      const page = await call(MINE as Handler, ann)
      expect(page.status).toBe(200)
      expect(page.body).toMatchObject({ id: labId, files: [{ name: "lab.cpp", maxKb: 100 }], window: { state: "open" }, submissions: [] })
      // The other Group's Student doesn't see it.
      expect((await call(LIST as Handler, cat)).body.labs).toEqual([])
      expect((await call(MINE as Handler, cat)).status).toBe(404)
    })

    it("ไม่ระบุกลุ่ม has its own window", async () => {
      await openFor("")
      expect((await call(LIST as Handler, cat)).body.labs).toHaveLength(1)
      expect((await call(LIST as Handler, ann)).body.labs).toEqual([])
    })

    it("Labs switched off → 404", async () => {
      await openFor("1")
      await setDisabledFeatures(f.db, f.course, ["lab"])
      expect((await call(LIST as Handler, ann)).status).toBe(404)
      expect((await submit(ann)).status).toBe(404)
    })
  })

  describe("submitting", () => {
    beforeEach(passFixtures)

    it("a file uploaded as `Lab1 (1).cpp` is stored as the pack's name, at the server's time, with its sha256", async () => {
      await openFor("1")
      const before = Date.now()
      const res = await submit(ann, { "lab.cpp": "int main() {}\n" }, "Lab1 (1).cpp")
      expect(res.status).toBe(201)
      expect(res.body.submissions).toHaveLength(1)
      expect(res.body.submissions[0]).toMatchObject({ isLate: false, status: "queued", queuePosition: 1, counted: true })
      expect(new Date(res.body.submissions[0].submittedAt).getTime()).toBeGreaterThanOrEqual(before)
      const { rows } = await f.db.query("SELECT files FROM lab_submissions")
      const files = typeof rows[0].files === "string" ? JSON.parse(rows[0].files) : rows[0].files
      expect(files).toEqual({
        "lab.cpp": { text: "int main() {}\n", sha256: createHash("sha256").update("int main() {}\n").digest("hex") },
      })
    })

    it.each([
      ["over max_kb", { "lab.cpp": "x".repeat(100 * 1024 + 1) }, "ไฟล์ใหญ่เกิน 100 KB"],
      ["binary", { "lab.cpp": new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 0, 0]) }, "เป็นไฟล์ binary — ส่งได้เฉพาะไฟล์ข้อความ"],
      ["not UTF-8", { "lab.cpp": new Uint8Array([0x61, 0xff, 0x62]) }, "ไม่ใช่ข้อความ UTF-8 — บันทึกไฟล์เป็น UTF-8 แล้วส่งใหม่"],
      ["missing", { "other.cpp": "x" }, "ยังไม่ได้เลือกไฟล์"],
    ])("a file %s → 400 with the message, nothing stored", async (_name, files, message) => {
      await openFor("1")
      const res = await submit(ann, files)
      expect(res.status).toBe(400)
      expect(res.body.errors).toEqual([{ file: "lab.cpp", message }])
      expect((await f.db.query("SELECT COUNT(*)::int AS n FROM lab_submissions")).rows[0].n).toBe(0)
    })

    it("a UTF-8 BOM is stripped", async () => {
      await openFor("1")
      const res = await submit(ann, { "lab.cpp": new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode("int x;\n")]) })
      expect(res.status).toBe(201)
      const src = await (SOURCE as Handler)(req(ann), ctx({ sid: String(res.body.submissions[0].id), file: "lab.cpp" }))
      expect(await src.text()).toBe("int x;\n")
    })

    it("before the window opens → 403; after the Close Date → 403", async () => {
      await setWindow("1", { opensAt: later(HOUR) })
      expect((await submit(ann)).status).toBe(403)
      await setWindow("1", { opensAt: ago(3 * HOUR), dueAt: ago(2 * HOUR), closesAt: ago(HOUR) })
      const closed = await submit(ann)
      expect(closed.status).toBe(403)
      expect(closed.body.state).toBe("closed")
      // A closed Lab is still the Student's to see.
      expect((await call(MINE as Handler, ann)).body.window.state).toBe("closed")
    })

    it("after the Due Date → accepted, marked late", async () => {
      await openFor("1", { opensAt: ago(2 * HOUR), dueAt: ago(HOUR), closesAt: later(HOUR) })
      const res = await submit(ann)
      expect(res.status).toBe(201)
      expect(res.body.submissions[0]).toMatchObject({ isLate: true })
    })

    it("a current Version whose Fixtures haven't passed takes no submission (403 not-verified)", async () => {
      await openFor("1")
      await f.db.query("UPDATE lab_versions SET fixtures_status = 'failed'")
      const res = await submit(ann)
      expect(res.status).toBe(403)
      expect(res.body.reason).toBe("not-verified")
    })

    it("a body over the cap is refused (413) even when it doesn't say its length", async () => {
      await openFor("1")
      const big = new Uint8Array(11 * 1024 * 1024)
      const stream = new ReadableStream({
        start(c) {
          c.enqueue(big)
          c.close()
        },
      })
      const r = new NextRequest("http://localhost/api/x", {
        method: "POST",
        body: stream,
        headers: { "content-type": "multipart/form-data; boundary=x" },
        duplex: "half",
      } as ConstructorParameters<typeof NextRequest>[1])
      r.cookies.set("session", sessionFor(ann))
      const res = await (SUBMIT as Handler)(r, ctx())
      expect(res.status).toBe(413)
    })

    it("staff can't submit (403)", async () => {
      await openFor("1")
      expect((await submit(f.ins.email)).status).toBe(403)
      expect((await submit(f.ta.email)).status).toBe(403)
    })

    it("again while queued → the earlier one is superseded; while running → the new one queues", async () => {
      await openFor("1")
      await submit(ann)
      const again = await submit(ann)
      expect(again.body.submissions.map((s: { status: string }) => s.status)).toEqual(["queued", "superseded"])
      await claimNextRun(f.db, new Date())
      const third = await submit(ann)
      expect(third.body.submissions.map((s: { status: string }) => s.status)).toEqual(["queued", "running", "superseded"])
    })

    it("of three submissions the third counts", async () => {
      await openFor("1")
      for (let i = 0; i < 3; i++) {
        await submit(ann)
        await passFixtures() // checks it, so none is superseded
      }
      const subs = (await call(MINE as Handler, ann)).body.submissions
      expect(subs.map((s: { counted: boolean; status: string }) => [s.counted, s.status])).toEqual([
        [true, "checked"],
        [false, "checked"],
        [false, "checked"],
      ])
    })
  })

  describe("the result and the source", () => {
    const SCRIPT: RunnerScript = {
      "io:T1": { stdout: "one\n" },
      "io:T2": { stdout: "<script>alert(1)</script>\n" },
      "io:T3": { stdout: "SECRET\n" },
    }
    let sid: string

    beforeEach(async () => {
      await passFixtures()
      await openFor("1")
      sid = String((await submit(ann, { "lab.cpp": "int main() { printf(\"x\"); }\n" })).body.submissions[0].id)
    })

    it("queued: its place in the queue and no result yet; checked: the Student View", async () => {
      const queued = await call(ONE as Handler, ann, { params: { sid } })
      expect(queued.body.submission).toMatchObject({ status: "queued", queuePosition: 1, result: null })
      await processNextRun(f.db, fakeLabRunner(SCRIPT), new Date())
      const { status, body } = await call(ONE as Handler, ann, { params: { sid } })
      expect(status).toBe(200)
      const s = body.submission
      expect(s).toMatchObject({ status: "checked", queuePosition: null, counted: true, files: ["lab.cpp"] })
      expect(s.staff).toBeUndefined()
      const io = s.result.steps.find((x: { id: string }) => x.id === "io")
      // Program output comes back as a plain string — the page renders it as text.
      expect(io.cases[1].failure).toEqual({ input: "2\n", expected: "two", lastLine: "<script>alert(1)</script>" })
      expect(io.cases[2]).toEqual({ id: "T3", label: "ซ่อน", hidden: true, passed: false, killed: null, failure: null })
      expect(JSON.stringify(body)).not.toContain("SECRET")
      expect(s.result.hints).toContainEqual({ id: "printf", label: "ยังใช้ printf/scanf" })
      expect(s.result.manualPending).toEqual(["R2", "R5"])
    })

    it("a manager gets the raw result and logs too", async () => {
      await processNextRun(f.db, fakeLabRunner(SCRIPT), new Date())
      const { body } = await call(ONE as Handler, f.ins.email, { params: { sid } })
      expect(body.submission.staff.logs.find((l: { id: string }) => l.id === "io:T3").stdout).toBe("SECRET\n")
    })

    it("the source is plain text with nosniff", async () => {
      const res = await (SOURCE as Handler)(req(ann), ctx({ sid, file: "lab.cpp" }))
      expect(res.status).toBe(200)
      expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8")
      expect(res.headers.get("x-content-type-options")).toBe("nosniff")
      expect(await res.text()).toBe("int main() { printf(\"x\"); }\n")
      expect((await (SOURCE as Handler)(req(ann), ctx({ sid, file: "toString" }))).status).toBe(404)
    })

    it("another Student asking for it, or its source → 404, like an unknown id; a TA → 403", async () => {
      expect((await call(ONE as Handler, ben, { params: { sid } })).status).toBe(404)
      expect((await (SOURCE as Handler)(req(ben), ctx({ sid, file: "lab.cpp" }))).status).toBe(404)
      expect((await call(ONE as Handler, ben, { params: { sid: "99999" } })).status).toBe(404)
      expect((await call(ONE as Handler, f.ta.email, { params: { sid } })).status).toBe(403)
      // Their own list never holds it.
      expect((await call(MINE as Handler, ben)).body.submissions).toEqual([])
    })
  })
})
