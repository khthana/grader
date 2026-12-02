import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { NextRequest, type NextResponse } from "next/server"
import { GET as LIST, POST as UPLOAD } from "./route"
import { POST as PREVIEW } from "./preview/route"
import { GET as GET_ONE, PUT as PUT_ONE, DELETE as DELETE_ONE } from "./[lid]/route"
import { courseFixture, setTestDb, setDisabledFeatures, sessionFor } from "@/lib/test-support/db"
import type { CourseFixture } from "@/lib/test-support/db"
import { createCourse, updateCourse } from "@/lib/courses/repository"
import { assignRole, createUser } from "@/lib/users/repository"
import { createEnrollment } from "@/lib/enrollments/repository"
import { listWeeks, seedWeeks } from "@/lib/weeks/repository"
import { listLogs } from "@/lib/logs"
import { processNextRun } from "@/lib/labs/queue"
import { fakeLabRunner, samplePackZip, zipPack } from "@/lib/test-support/lab"

type Handler = (req: NextRequest, ctx: { params: Promise<never> }) => Promise<NextResponse>

describe("/api/courses/[code]/[year]/[semester]/labs (#160)", () => {
  let f: CourseFixture
  const studentEmail = "s@kmitl.ac.th"

  const ctx = (extra: Record<string, string> = {}) => ({
    params: Promise.resolve({
      code: f.course.code,
      year: String(f.course.year),
      semester: String(f.course.semester),
      ...extra,
    }) as Promise<never>,
  })
  function withSession(r: NextRequest, email: string) {
    r.cookies.set("session", sessionFor(email))
    return r
  }
  async function call(handler: Handler, method: string, email: string, body?: unknown, extra?: Record<string, string>) {
    const r = new NextRequest("http://localhost/api/x", {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const res = await handler(withSession(r, email), ctx(extra))
    return { status: res.status, body: await res.json() }
  }
  async function upload(
    handler: Handler,
    email: string,
    zip: Uint8Array | null = samplePackZip(),
    fields: Record<string, string> = {}
  ) {
    const form = new FormData()
    if (zip) form.set("file", new File([zip as BlobPart], "lab1.zip"))
    for (const [k, v] of Object.entries(fields)) form.set(k, v)
    const r = new NextRequest("http://localhost/api/x", { method: "POST", body: form })
    const res = await handler(withSession(r, email), ctx())
    return { status: res.status, body: await res.json() }
  }
  async function createLab(fields: Record<string, string> = {}) {
    const res = await upload(UPLOAD as Handler, f.ins.email, samplePackZip(), fields)
    expect(res.status).toBe(201)
    return res.body.lab as { id: number }
  }
  const lastLog = async () => (await listLogs(f.db, { page: 1, pageSize: 1 })).logs[0]
  const runCount = async () => (await f.db.query("SELECT COUNT(*)::int AS n FROM lab_runs")).rows[0].n

  beforeEach(async () => {
    f = await courseFixture()
    setTestDb(f.db)
    await updateCourse(f.db, f.course, { nameTh: f.course.nameTh, nameEn: f.course.nameEn, language: "cpp" })
    const s = await createUser(f.db, { email: studentEmail, name: "S" })
    await assignRole(f.db, s.id, "Student")
    await createEnrollment(f.db, {
      courseCode: f.course.code,
      courseYear: f.course.year,
      courseSemester: f.course.semester,
      userId: s.id,
    })
  })
  afterEach(() => setTestDb(null))

  describe("upload", () => {
    it("a valid pack → a Lab with Version 1 pending, its Fixtures run queued, logged lab.create", async () => {
      const res = await upload(UPLOAD as Handler, f.ins.email)
      expect(res.status).toBe(201)
      expect(res.body.lab).toMatchObject({ title: "Lab ตัวอย่าง", versionNo: 1, fixturesStatus: "pending", weekNo: null })
      expect(res.body.notices).toEqual(expect.arrayContaining([expect.stringContaining("id")]))
      expect(await runCount()).toBe(1)
      const log = await lastLog()
      expect(log).toMatchObject({ action: "lab.create", targetId: res.body.lab.id, detail: "Lab ตัวอย่าง (version 1)" })
    })

    it("a broken pack → 400 with every error by path, nothing saved", async () => {
      const zip = zipPack({ "pack.json": { format: 1 }, "fixtures/expected.json": {} })
      const res = await upload(UPLOAD as Handler, f.ins.email, zip)
      expect(res.status).toBe(400)
      expect(res.body.errors.length).toBeGreaterThan(0)
      expect(res.body.errors[0]).toEqual({ path: expect.any(String), message: expect.any(String) })
      expect((await f.db.query("SELECT COUNT(*)::int AS n FROM labs")).rows[0].n).toBe(0)
      expect(await runCount()).toBe(0)
    })

    it("no file, or not a zip → 400", async () => {
      expect((await upload(UPLOAD as Handler, f.ins.email, null)).status).toBe(400)
      const notZip = await upload(UPLOAD as Handler, f.ins.email, new TextEncoder().encode("hello"))
      expect(notZip.status).toBe(400)
      expect(notZip.body.errors).toEqual([{ path: "", message: "ไฟล์ต้องเป็น zip" }])
    })

    it("an optional Week label of this course; another course's Week → 400", async () => {
      const [w1] = await listWeeks(f.db, f.course)
      const lab = await createLab({ weekId: String(w1.id) })
      expect((await call(GET_ONE as Handler, "GET", f.ins.email, undefined, { lid: String(lab.id) })).body.lab.weekNo).toBe(1)

      const other = await createCourse(f.db, { code: "C02", year: 2567, semester: 1, nameTh: "อื่น", nameEn: "Other" })
      await seedWeeks(f.db, other)
      const [ow] = await listWeeks(f.db, other)
      expect((await upload(UPLOAD as Handler, f.ins.email, samplePackZip(), { weekId: String(ow.id) })).status).toBe(400)
      expect((await upload(UPLOAD as Handler, f.ins.email, samplePackZip(), { weekId: "x" })).status).toBe(400)
    })

    it("preview parses without saving", async () => {
      const res = await upload(PREVIEW as Handler, f.ins.email)
      expect(res.status).toBe(200)
      expect(res.body).toMatchObject({
        pack: { title: "Lab ตัวอย่าง", maxPoints: 10 },
        overlayFiles: ["check.cpp"],
        fixtureNames: ["01.cpp"],
      })
      expect((await upload(PREVIEW as Handler, f.ins.email, zipPack({ "x.txt": "x" }))).status).toBe(400)
      expect((await f.db.query("SELECT COUNT(*)::int AS n FROM labs")).rows[0].n).toBe(0)
    })
  })

  describe("list, read, Week label, delete", () => {
    it("lists the course's Labs with their current Version's status", async () => {
      const lab = await createLab()
      const res = await call(LIST as Handler, "GET", f.ins.email)
      expect(res.status).toBe(200)
      expect(res.body.labs).toEqual([expect.objectContaining({ id: lab.id, versionNo: 1, fixturesStatus: "pending" })])
    })

    it("shows the Fixtures report once the lab-worker has checked them", async () => {
      const lab = await createLab()
      await processNextRun(f.db, fakeLabRunner(), new Date())
      const res = await call(GET_ONE as Handler, "GET", f.ins.email, undefined, { lid: String(lab.id) })
      expect(res.status).toBe(200)
      expect(res.body.lab.fixturesStatus).toBe("passed")
      expect(res.body.lab.versions[0]).toMatchObject({
        versionNo: 1,
        fixturesStatus: "passed",
        fixturesRun: { status: "done" },
        fixturesReport: { passed: true, fixtures: [{ name: "01.cpp", mismatches: [] }] },
      })
    })

    it("PUT sets or clears the Week label, logged lab.update", async () => {
      const lab = await createLab()
      const [, w2] = await listWeeks(f.db, f.course)
      const lid = String(lab.id)
      expect((await call(PUT_ONE as Handler, "PUT", f.ins.email, { weekId: w2.id }, { lid })).body.lab.weekNo).toBe(2)
      expect((await call(PUT_ONE as Handler, "PUT", f.ins.email, { weekId: null }, { lid })).body.lab.weekNo).toBeNull()
      expect((await call(PUT_ONE as Handler, "PUT", f.ins.email, { weekId: 9999 }, { lid })).status).toBe(400)
      expect((await call(PUT_ONE as Handler, "PUT", f.ins.email, { weekId: "2" }, { lid })).status).toBe(400)
      expect((await lastLog())).toMatchObject({ action: "lab.update", targetId: lab.id })
    })

    it("DELETE removes the Lab with its Versions and runs, logged lab.delete", async () => {
      const lab = await createLab()
      const lid = String(lab.id)
      expect((await call(DELETE_ONE as Handler, "DELETE", f.ins.email, undefined, { lid })).status).toBe(200)
      expect((await call(GET_ONE as Handler, "GET", f.ins.email, undefined, { lid })).status).toBe(404)
      expect(await runCount()).toBe(0)
      expect((await lastLog())).toMatchObject({ action: "lab.delete", targetId: lab.id })
      expect((await call(DELETE_ONE as Handler, "DELETE", f.ins.email, undefined, { lid })).status).toBe(404)
    })

    it("another course's Lab, or a bad id → 404", async () => {
      const lab = await createLab()
      const other = await createCourse(f.db, { code: "C02", year: 2567, semester: 1, nameTh: "อื่น", nameEn: "Other", language: "cpp" })
      await f.db.query("UPDATE labs SET course_code = $1 WHERE id = $2", [other.code, lab.id])
      expect((await call(GET_ONE as Handler, "GET", f.ins.email, undefined, { lid: String(lab.id) })).status).toBe(404)
      expect((await call(GET_ONE as Handler, "GET", f.ins.email, undefined, { lid: "abc" })).status).toBe(404)
    })
  })

  describe("access", () => {
    it("TA and Students can't reach the instructor routes (403); a Student lists open Labs", async () => {
      const lab = await createLab()
      const lid = String(lab.id)
      expect((await call(LIST as Handler, "GET", f.ta.email)).status).toBe(403)
      // A Student lists only the Labs open for them (#161) — none yet.
      expect(await call(LIST as Handler, "GET", studentEmail)).toEqual({ status: 200, body: { labs: [] } })
      for (const email of [f.ta.email, studentEmail]) {
        expect((await upload(UPLOAD as Handler, email)).status).toBe(403)
        expect((await upload(PREVIEW as Handler, email)).status).toBe(403)
        expect((await call(GET_ONE as Handler, "GET", email, undefined, { lid })).status).toBe(403)
        expect((await call(PUT_ONE as Handler, "PUT", email, { weekId: null }, { lid })).status).toBe(403)
        expect((await call(DELETE_ONE as Handler, "DELETE", email, undefined, { lid })).status).toBe(403)
      }
    })

    it("Labs switched off, or a course in a language without Labs → 404", async () => {
      const lab = await createLab()
      await setDisabledFeatures(f.db, f.course, ["lab"])
      expect((await call(LIST as Handler, "GET", f.ins.email)).status).toBe(404)
      expect((await call(GET_ONE as Handler, "GET", f.ins.email, undefined, { lid: String(lab.id) })).status).toBe(404)
      await setDisabledFeatures(f.db, f.course, [])
      await updateCourse(f.db, f.course, { nameTh: f.course.nameTh, nameEn: f.course.nameEn, language: "python" })
      expect((await upload(UPLOAD as Handler, f.ins.email)).status).toBe(404)
    })
  })
})
