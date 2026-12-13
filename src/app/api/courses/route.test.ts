import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { NextRequest } from "next/server"
import { GET, POST } from "./route"
import { createUser, assignRole } from "@/lib/users/repository"
import { createCourse, assignInstructor } from "@/lib/courses/repository"
import { listWeeks, DEFAULT_WEEKS } from "@/lib/weeks/repository"
import { freshDb, setTestDb, sessionFor, type Queryable } from "@/lib/test-support/db"
import type { CourseRecord } from "@/lib/courses/types"

function req(sessionToken?: string): NextRequest {
  const r = new NextRequest("http://localhost/api/courses")
  if (sessionToken) r.cookies.set("session", sessionToken)
  return r
}

function postReq(body: unknown, token?: string): NextRequest {
  const r = new NextRequest("http://localhost/api/courses", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
  if (token) r.cookies.set("session", token)
  return r
}

async function seedRole(db: Queryable, email: string, role: string) {
  const u = await createUser(db, { email, name: role })
  await assignRole(db, u.id, role)
  return u
}

const newCourse = { code: "01076021", year: 2567, semester: 1, nameTh: "โครงสร้างข้อมูล", nameEn: "Data Structures" }

describe("GET /api/courses", () => {
  let db: Queryable

  beforeEach(() => {
    db = freshDb()
    setTestDb(db)
  })

  afterEach(() => setTestDb(null))

  it("returns 401 when not signed in", async () => {
    const res = await GET(req())
    expect(res.status).toBe(401)
  })

  it("returns every course for an Admin", async () => {
    const admin = await createUser(db, { email: "admin@kmitl.ac.th", name: "Admin" })
    await assignRole(db, admin.id, "Admin")
    await createCourse(db, { code: "C1", year: 2567, semester: 1, nameTh: "หนึ่ง", nameEn: "One" })
    await createCourse(db, { code: "C2", year: 2567, semester: 1, nameTh: "สอง", nameEn: "Two" })

    const res = await GET(req(sessionFor("admin@kmitl.ac.th")))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.courses.map((c: { code: string }) => c.code).sort()).toEqual(["C1", "C2"])
  })

  it("returns only assigned courses for an Instructor", async () => {
    const ins = await createUser(db, { email: "ins@kmitl.ac.th", name: "Ins" })
    await assignRole(db, ins.id, "Instructor")
    const mine = await createCourse(db, { code: "MINE", year: 2567, semester: 1, nameTh: "ของฉัน", nameEn: "Mine" })
    await createCourse(db, { code: "OTHER", year: 2567, semester: 1, nameTh: "อื่น", nameEn: "Other" })
    await assignInstructor(db, mine, ins.id)

    const res = await GET(req(sessionFor("ins@kmitl.ac.th")))
    const body = await res.json()
    expect(body.courses.map((c: { code: string }) => c.code)).toEqual(["MINE"])
  })
})

describe("POST /api/courses", () => {
  let db: Queryable
  beforeEach(() => {
    db = freshDb()
    setTestDb(db)
  })
  afterEach(() => setTestDb(null))

  it("returns 401 when not signed in", async () => {
    const res = await POST(postReq(newCourse))
    expect(res.status).toBe(401)
  })

  it("returns 403 for a TA (no course management)", async () => {
    await seedRole(db, "ta@kmitl.ac.th", "TA")
    const res = await POST(postReq(newCourse, sessionFor("ta@kmitl.ac.th")))
    expect(res.status).toBe(403)
  })

  it("returns 400 when required fields are missing", async () => {
    await seedRole(db, "ins@kmitl.ac.th", "Instructor")
    const res = await POST(postReq({ code: "", year: 2567, semester: 1, nameTh: "", nameEn: "" }, sessionFor("ins@kmitl.ac.th")))
    expect(res.status).toBe(400)
  })

  it("returns 400 for semester 3 — a Term is semester 1 or 2 (#153)", async () => {
    await seedRole(db, "ins@kmitl.ac.th", "Instructor")
    const res = await POST(postReq({ ...newCourse, semester: 3 }, sessionFor("ins@kmitl.ac.th")))
    expect(res.status).toBe(400)
    expect((await res.json()).errors.semester).toBe("ภาคการศึกษาต้องเป็น 1 หรือ 2")
  })

  it("creates the course, assigns the creator, and logs course.create", async () => {
    const ins = await seedRole(db, "ins@kmitl.ac.th", "Instructor")

    const res = await POST(postReq(newCourse, sessionFor("ins@kmitl.ac.th")))
    expect(res.status).toBe(201)

    const list = await GET(req(sessionFor("ins@kmitl.ac.th")))
    const body = await list.json()
    expect(body.courses.map((c: { code: string }) => c.code)).toEqual(["01076021"])

    const logs = await db.query<{ action: string }>(
      "SELECT action FROM user_logs WHERE action = 'course.create'"
    )
    expect(logs.rows).toHaveLength(1)
    void ins
  })

  it("seeds the default weeks for the newly created course", async () => {
    await seedRole(db, "ins@kmitl.ac.th", "Instructor")
    const res = await POST(postReq(newCourse, sessionFor("ins@kmitl.ac.th")))
    expect(res.status).toBe(201)
    const courseRecord = (await res.json()) as CourseRecord
    const weeks = await listWeeks(db, courseRecord)
    expect(weeks).toHaveLength(DEFAULT_WEEKS)
    expect(weeks[0].topic).toBe("")
  })

  it("returns 409 for a duplicate course code", async () => {
    await seedRole(db, "ins@kmitl.ac.th", "Instructor")
    await POST(postReq(newCourse, sessionFor("ins@kmitl.ac.th")))

    const dup = await POST(postReq(newCourse, sessionFor("ins@kmitl.ac.th")))
    expect(dup.status).toBe(409)
  })

  it("persists a chosen language and defaults to python when absent", async () => {
    await seedRole(db, "ins@kmitl.ac.th", "Instructor")

    const cRes = await POST(postReq({ ...newCourse, language: "c" }, sessionFor("ins@kmitl.ac.th")))
    expect(cRes.status).toBe(201)
    expect((await cRes.json()).language).toBe("c")

    const pyRes = await POST(
      postReq({ code: "OTHER", year: 2567, semester: 1, nameTh: "อื่น", nameEn: "Other" }, sessionFor("ins@kmitl.ac.th"))
    )
    expect((await pyRes.json()).language).toBe("python")
  })

  it("returns 400 for an unsupported language", async () => {
    await seedRole(db, "ins@kmitl.ac.th", "Instructor")
    const res = await POST(postReq({ ...newCourse, language: "rust" }, sessionFor("ins@kmitl.ac.th")))
    expect(res.status).toBe(400)
  })
})

// #123 — Course Features on create.
describe("POST /api/courses — Course Features", () => {
  let db: Queryable

  beforeEach(async () => {
    db = freshDb()
    setTestDb(db)
    await seedRole(db, "ins@kmitl.ac.th", "Instructor")
  })

  afterEach(() => setTestDb(null))

  it("a new course has every Feature on when none are sent — but Labs only in C++ (#160)", async () => {
    const res = await POST(postReq(newCourse, sessionFor("ins@kmitl.ac.th")))
    expect((await res.json()).features).toEqual({ syllabus: true, materials: true, quizzes: true, programming: true, "graded-quiz": true, lab: false, "usecase-game": true })
    const cpp = await POST(postReq({ ...newCourse, code: "C02", language: "cpp" }, sessionFor("ins@kmitl.ac.th")))
    expect((await cpp.json()).features.lab).toBe(true)
  })

  it("rejects Labs sent on in a language the Runner can't check, with 400 (#160)", async () => {
    const res = await POST(postReq({ ...newCourse, features: { lab: true } }, sessionFor("ins@kmitl.ac.th")))
    expect(res.status).toBe(400)
    expect((await res.json()).errors.features).toBe("Lab เปิดได้เฉพาะรายวิชาภาษา C++")
  })

  it("stores the Features sent", async () => {
    const res = await POST(postReq({ ...newCourse, features: { quizzes: false } }, sessionFor("ins@kmitl.ac.th")))
    expect(res.status).toBe(201)
    expect((await res.json()).features).toEqual({ syllabus: true, materials: true, quizzes: false, programming: true, "graded-quiz": true, lab: false, "usecase-game": true })
  })

  it("rejects Teaching Materials without Syllabus, and a wrong-typed value, with 400", async () => {
    const bad = await POST(postReq({ ...newCourse, features: { syllabus: false } }, sessionFor("ins@kmitl.ac.th")))
    expect(bad.status).toBe(400)
    expect((await bad.json()).errors.features).toBeTruthy()
    const wrong = await POST(postReq({ ...newCourse, features: "all" }, sessionFor("ins@kmitl.ac.th")))
    expect(wrong.status).toBe(400)
  })
})

describe("POST /api/courses — Graded Quiz Category Score (#146)", () => {
  let db: Queryable
  beforeEach(async () => {
    db = freshDb()
    setTestDb(db)
    await seedRole(db, "ins@kmitl.ac.th", "Instructor")
  })
  afterEach(() => setTestDb(null))

  it("defaults to 10 points, nothing dropped", async () => {
    const res = await POST(postReq(newCourse, sessionFor("ins@kmitl.ac.th")))
    expect((await res.json()).gradedQuizCategory).toEqual({ scaleTo: 10, dropLowest: 0 })
  })

  it("stores a sent setting", async () => {
    const res = await POST(postReq({ ...newCourse, gradedQuizCategory: { scaleTo: 15, dropLowest: 1 } }, sessionFor("ins@kmitl.ac.th")))
    expect(res.status).toBe(201)
    expect((await res.json()).gradedQuizCategory).toEqual({ scaleTo: 15, dropLowest: 1 })
  })

  it("rejects a bad one with errors.gradedQuizCategory", async () => {
    const res = await POST(postReq({ ...newCourse, gradedQuizCategory: { dropLowest: -1 } }, sessionFor("ins@kmitl.ac.th")))
    expect(res.status).toBe(400)
    expect((await res.json()).errors.gradedQuizCategory).toBeTruthy()
  })

  it("takes the Lab Category Score setting too (#163) — default 10, nothing dropped", async () => {
    const plain = await POST(postReq(newCourse, sessionFor("ins@kmitl.ac.th")))
    expect((await plain.json()).labCategory).toEqual({ scaleTo: 10, dropLowest: 0 })
    const bad = await POST(postReq({ ...newCourse, code: "01076999", labCategory: { scaleTo: -1 } }, sessionFor("ins@kmitl.ac.th")))
    expect(bad.status).toBe(400)
    expect((await bad.json()).errors.labCategory).toBeTruthy()
    const sent = await POST(postReq({ ...newCourse, code: "01076998", labCategory: { scaleTo: 25, dropLowest: 1 } }, sessionFor("ins@kmitl.ac.th")))
    expect((await sent.json()).labCategory).toEqual({ scaleTo: 25, dropLowest: 1 })
  })

  it("takes the Project Category Score setting too (#213) — default 10, nothing dropped", async () => {
    const plain = await POST(postReq(newCourse, sessionFor("ins@kmitl.ac.th")))
    expect((await plain.json()).projectCategory).toEqual({ scaleTo: 10, dropLowest: 0 })
    const bad = await POST(postReq({ ...newCourse, code: "01076999", projectCategory: { scaleTo: -1 } }, sessionFor("ins@kmitl.ac.th")))
    expect((await bad.json()).errors.projectCategory).toBeTruthy()
    const sent = await POST(postReq({ ...newCourse, code: "01076998", projectCategory: { scaleTo: 15, dropLowest: 0 } }, sessionFor("ins@kmitl.ac.th")))
    expect((await sent.json()).projectCategory).toEqual({ scaleTo: 15, dropLowest: 0 })
  })
})
