import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { NextRequest } from "next/server"
import { GET, PUT } from "./route"
import { POST as DUPLICATE } from "./duplicate/route"
import { getCourseByKey } from "@/lib/courses/repository"
import { createUser, assignRole } from "@/lib/users/repository"
import { courseFixture, setTestDb, sessionFor } from "@/lib/test-support/db"
import type { CourseFixture } from "@/lib/test-support/db"

// #123 — the Course Feature setting is stored and edited through the course API.
describe("Course Features — course GET/PUT and duplication", () => {
  let f: CourseFixture
  const allOn = { syllabus: true, materials: true, quizzes: true, programming: true, "graded-quiz": true, lab: false, "usecase-game": true } // a Python course: no Labs (#160)

  function req(method: string, body?: unknown, email?: string, path = ""): NextRequest {
    const r = new NextRequest(
      `http://localhost/api/courses/${f.course.code}/${f.course.year}/${f.course.semester}${path}`,
      { method, body: body === undefined ? undefined : JSON.stringify(body) }
    )
    r.cookies.set("session", sessionFor(email ?? f.ins.email))
    return r
  }

  const ctx = () => ({
    params: Promise.resolve({ code: f.course.code, year: String(f.course.year), semester: String(f.course.semester) }),
  })

  const put = (body: unknown, email?: string) => PUT(req("PUT", { nameTh: "ก", nameEn: "A", ...(body as object) }, email), ctx())

  beforeEach(async () => {
    f = await courseFixture()
    setTestDb(f.db)
  })

  afterEach(() => setTestDb(null))

  it("an existing course has every Feature on", async () => {
    const res = await GET(req("GET"), ctx())
    expect((await res.json()).features).toEqual(allOn)
  })

  it("PUT stores the Features and GET reads them back", async () => {
    const res = await put({ features: { quizzes: false, programming: false } })
    expect(res.status).toBe(200)
    const read = await (await GET(req("GET"), ctx())).json()
    expect(read.features).toEqual({ syllabus: true, materials: true, quizzes: false, programming: false, "graded-quiz": true, lab: false, "usecase-game": true })
  })

  it("PUT without features keeps the stored setting", async () => {
    await put({ features: { quizzes: false } })
    await put({})
    expect((await getCourseByKey(f.db, f.course))?.features.quizzes).toBe(false)
  })

  it("PUT rejects Teaching Materials without Syllabus and a wrong-typed value (setting unchanged)", async () => {
    const bad = await put({ features: { syllabus: false } })
    expect(bad.status).toBe(400)
    expect((await bad.json()).errors.features).toBeTruthy()
    expect((await put({ features: { quizzes: 0 } })).status).toBe(400)
    expect((await getCourseByKey(f.db, f.course))?.features).toEqual(allOn)
  })

  it("a TA cannot change the Features", async () => {
    const res = await put({ features: { quizzes: false } }, f.ta.email)
    expect(res.status).toBe(403)
    expect((await getCourseByKey(f.db, f.course))?.features.quizzes).toBe(true)
  })

  it("an Admin not on the course's staff can change the Features", async () => {
    const admin = await createUser(f.db, { email: "admin@kmitl.ac.th", name: "Admin" })
    await assignRole(f.db, admin.id, "Admin")
    const res = await put({ features: { programming: false } }, admin.email)
    expect(res.status).toBe(200)
    expect((await getCourseByKey(f.db, f.course))?.features.programming).toBe(false)
  })

  it("logs course.update with what was switched", async () => {
    await put({ features: { syllabus: false, materials: false } })
    await put({ features: { syllabus: true } })
    const { rows } = await f.db.query<{ detail: string | null }>(
      `SELECT detail FROM user_logs WHERE action = 'course.update' ORDER BY id`
    )
    expect(rows.map((r) => r.detail)).toEqual(["ปิด ประมวลรายวิชา, ปิด เอกสารการสอน", "เปิด ประมวลรายวิชา"])
  })

  it("Course Duplication copies the Feature setting", async () => {
    await put({ features: { quizzes: false } })
    const res = await DUPLICATE(req("POST", { year: 2568, semester: 1 }, undefined, "/duplicate"), ctx())
    expect(res.status).toBe(201)
    const copy = await getCourseByKey(f.db, { code: f.course.code, year: 2568, semester: 1 })
    expect(copy?.features).toEqual({ ...allOn, quizzes: false })
  })
})

// #146 — the Graded Quiz Category Score setting, edited through the same PUT.
describe("Graded Quiz Category Score — course PUT", () => {
  let f: CourseFixture
  const ctx = () => ({
    params: Promise.resolve({ code: f.course.code, year: String(f.course.year), semester: String(f.course.semester) }),
  })
  function put(body: object) {
    const r = new NextRequest("http://localhost/api/x", { method: "PUT", body: JSON.stringify({ nameTh: "ก", nameEn: "A", ...body }) })
    r.cookies.set("session", sessionFor(f.ins.email))
    return PUT(r, ctx())
  }
  const stored = async () => (await getCourseByKey(f.db, f.course))?.gradedQuizCategory

  beforeEach(async () => {
    f = await courseFixture()
    setTestDb(f.db)
  })
  afterEach(() => setTestDb(null))

  it("stores it, logs the change, and keeps it when omitted", async () => {
    const res = await put({ gradedQuizCategory: { scaleTo: 12.5, dropLowest: 1 } })
    expect(res.status).toBe(200)
    expect(await stored()).toEqual({ scaleTo: 12.5, dropLowest: 1 })
    const { rows } = await f.db.query(`SELECT detail FROM user_logs WHERE action = 'course.update'`)
    expect(rows[0].detail).toBe("คะแนนหมวด Quiz 10 ตัด 0 → 12.5 ตัด 1")
    await put({})
    expect(await stored()).toEqual({ scaleTo: 12.5, dropLowest: 1 })
  })

  it("rejects a bad value, setting unchanged", async () => {
    for (const bad of [{ scaleTo: 0 }, { scaleTo: 1.234 }, { dropLowest: 2.5 }, "x"]) {
      const res = await put({ gradedQuizCategory: bad })
      expect(res.status).toBe(400)
      expect((await res.json()).errors.gradedQuizCategory).toBeTruthy()
    }
    expect(await stored()).toEqual({ scaleTo: 10, dropLowest: 0 })
  })

  // The Lab Category Score setting (#163) — the same rule, its own columns.
  it("stores the Lab setting apart, logs it as คะแนนหมวด Lab, keeps it when omitted", async () => {
    const res = await put({ labCategory: { scaleTo: 30, dropLowest: 2 } })
    expect(res.status).toBe(200)
    const course = await getCourseByKey(f.db, f.course)
    expect(course?.labCategory).toEqual({ scaleTo: 30, dropLowest: 2 })
    expect(course?.gradedQuizCategory).toEqual({ scaleTo: 10, dropLowest: 0 })
    const { rows } = await f.db.query(`SELECT detail FROM user_logs WHERE action = 'course.update'`)
    expect(rows[0].detail).toBe("คะแนนหมวด Lab 10 ตัด 0 → 30 ตัด 2")
    await put({})
    expect((await getCourseByKey(f.db, f.course))?.labCategory).toEqual({ scaleTo: 30, dropLowest: 2 })
  })

  it("rejects a bad Lab setting with errors.labCategory", async () => {
    const res = await put({ labCategory: { dropLowest: 21 } })
    expect(res.status).toBe(400)
    expect((await res.json()).errors.labCategory).toBeTruthy()
    expect((await getCourseByKey(f.db, f.course))?.labCategory).toEqual({ scaleTo: 10, dropLowest: 0 })
  })

  // The Project Category Score setting (#213) — apart from the Lab one.
  it("stores the Project setting apart from the Lab one, logs it as คะแนนหมวด Project", async () => {
    const res = await put({ projectCategory: { scaleTo: 15, dropLowest: 1 } })
    expect(res.status).toBe(200)
    const course = await getCourseByKey(f.db, f.course)
    expect(course?.projectCategory).toEqual({ scaleTo: 15, dropLowest: 1 })
    expect(course?.labCategory).toEqual({ scaleTo: 10, dropLowest: 0 })
    const { rows } = await f.db.query(`SELECT detail FROM user_logs WHERE action = 'course.update'`)
    expect(rows[0].detail).toBe("คะแนนหมวด Project 10 ตัด 0 → 15 ตัด 1")
    const bad = await put({ projectCategory: { dropLowest: 21 } })
    expect(bad.status).toBe(400)
    expect((await bad.json()).errors.projectCategory).toBeTruthy()
  })
})
