import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { NextRequest, type NextResponse } from "next/server"
import { GET as LIST, POST as IMPORT } from "./route"
import { POST as PREVIEW } from "./preview/route"
import { GET as GET_ONE, PUT as PUT_ONE, DELETE as DELETE_ONE } from "./[gid]/route"
import { PUT as SET_MILESTONE } from "./[gid]/milestone/route"
import { courseFixture, setTestDb, setDisabledFeatures, sessionFor } from "@/lib/test-support/db"
import type { CourseFixture } from "@/lib/test-support/db"
import { updateCourse } from "@/lib/courses/repository"
import { assignRole, createUser } from "@/lib/users/repository"
import { createEnrollment } from "@/lib/enrollments/repository"
import { listWeeks } from "@/lib/weeks/repository"
import { createCourse } from "@/lib/courses/repository"
import { listLogs } from "@/lib/logs"
import w03 from "@/lib/graded-quizzes/fixtures/w03-quiz.json"
import exitTicket from "@/lib/graded-quizzes/fixtures/exit-ticket.json"
import { setTestVerifier } from "@/lib/graded-quizzes/verifier"
import { parseGradedQuizImport } from "@/lib/graded-quizzes/import"
import { fakeVerifierFor } from "@/lib/test-support/graded-quiz"
import { seedProjectMilestone } from "@/lib/test-support/lab"

type Handler = (req: NextRequest, ctx: { params: Promise<never> }) => Promise<NextResponse>

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T

describe("/api/courses/[code]/[year]/[semester]/graded-quizzes (#135)", () => {
  let f: CourseFixture
  const studentEmail = "s@kmitl.ac.th"

  function req(method: string, email: string, body?: unknown) {
    const r = new NextRequest("http://localhost/api/x", {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    r.cookies.set("session", sessionFor(email))
    return r
  }
  const ctx = (extra: Record<string, string> = {}) => ({
    params: Promise.resolve({
      code: f.course.code,
      year: String(f.course.year),
      semester: String(f.course.semester),
      ...extra,
    }) as Promise<never>,
  })
  async function call(handler: Handler, method: string, email: string, body?: unknown, extra?: Record<string, string>) {
    const res = await handler(req(method, email, body), ctx(extra))
    return { status: res.status, body: await res.json() }
  }
  async function importW03(extra: Record<string, unknown> = {}) {
    const res = await call(IMPORT as Handler, "POST", f.ins.email, { data: w03, ...extra })
    expect(res.status).toBe(201)
    return res.body.gradedQuiz as { id: number }
  }

  beforeEach(async () => {
    f = await courseFixture()
    setTestDb(f.db)
    const parsed = parseGradedQuizImport(w03, { language: "cpp" })
    if (!parsed.ok) throw new Error("W3 fixture does not parse")
    setTestVerifier(fakeVerifierFor(parsed.quiz))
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
  afterEach(() => {
    setTestDb(null)
    setTestVerifier(null)
  })

  describe("import", () => {
    it("imports the Week 3 Graded Quiz as Version 1, verified, and logs it", async () => {
      const res = await call(IMPORT as Handler, "POST", f.ins.email, { data: w03 })
      expect(res.status).toBe(201)
      expect(res.body.gradedQuiz).toMatchObject({
        title: "Quiz สัปดาห์ที่ 3: Constructor, Destructor และ Exception",
        timeLimitMin: 20,
        weekId: null,
        versionNo: 1,
        maxScore: 6,
        verifyStatus: "passed",
      })
      const { logs } = await listLogs(f.db, { page: 1, pageSize: 50 })
      expect(logs.map((l) => l.action)).toContain("graded-quiz.create")
    })

    it("a quiz with no program to check needs no verify", async () => {
      const data = clone(w03) as unknown as { sections: { questions: { type: string; verify?: unknown }[] }[] }
      data.sections = data.sections.slice(1)
      for (const s of data.sections) for (const q of s.questions) delete q.verify
      const res = await call(IMPORT as Handler, "POST", f.ins.email, { data })
      expect(res.status).toBe(201)
      expect(res.body.gradedQuiz.verifyStatus).toBe("not-needed")
    })

    it("labels it with a Week of this course, and refuses another course's Week", async () => {
      const [week] = await listWeeks(f.db, f.course)
      const ok = await call(IMPORT as Handler, "POST", f.ins.email, { data: w03, weekId: week.id })
      expect(ok.body.gradedQuiz).toMatchObject({ weekId: week.id, weekNo: week.weekNo })

      const other = await createCourse(f.db, { code: "C02", year: 2567, semester: 1, nameTh: "ข", nameEn: "B" })
      const { seedWeeks } = await import("@/lib/weeks/repository")
      await seedWeeks(f.db, other)
      const [otherWeek] = await listWeeks(f.db, other)
      const bad = await call(IMPORT as Handler, "POST", f.ins.email, { data: w03, weekId: otherWeek.id })
      expect(bad.status).toBe(400)
    })

    it("returns every problem with its path, and saves nothing", async () => {
      const data = clone(w03) as unknown as { kind: string }
      data.kind = "pretest"
      const res = await call(IMPORT as Handler, "POST", f.ins.email, { data })
      expect(res.status).toBe(400)
      expect(res.body.errors).toEqual([expect.objectContaining({ path: "kind" })])
      const list = await call(LIST as Handler, "GET", f.ins.email)
      expect(list.body.gradedQuizzes).toEqual([])
    })

    it("checks the file against the course's language", async () => {
      await updateCourse(f.db, f.course, { nameTh: f.course.nameTh, nameEn: f.course.nameEn, language: "python" })
      const res = await call(IMPORT as Handler, "POST", f.ins.email, { data: w03 })
      expect(res.status).toBe(400)
      expect(res.body.errors.map((e: { path: string }) => e.path)).toContain("language.id")
    })
  })

  it("a key already used in this course is a 409 (the key ties a file to its Versions)", async () => {
    await importW03()
    const res = await call(IMPORT as Handler, "POST", f.ins.email, { data: w03 })
    expect(res.status).toBe(409)
  })

  it("re-import refuses a file with a different key", async () => {
    const { id } = await importW03()
    const data = clone(w03) as unknown as { key: string }
    data.key = "OOP-W04-quiz"
    const res = await call(PUT_ONE as Handler, "PUT", f.ins.email, { data }, { gid: String(id) })
    expect(res.status).toBe(400)
    expect(res.body.errors).toEqual([expect.objectContaining({ path: "key" })])
  })

  describe("Exit Ticket — kind exit (#194)", () => {
    it("imports as an Exit Ticket, listed with its kind", async () => {
      const res = await call(IMPORT as Handler, "POST", f.ins.email, { data: exitTicket })
      expect(res.status).toBe(201)
      expect(res.body.gradedQuiz).toMatchObject({ kind: "exit", verifyStatus: "not-needed" })
      const { logs } = await listLogs(f.db, { page: 1, pageSize: 50 })
      expect(logs.find((l) => l.action === "graded-quiz.create")?.detail).toBe("Exit Ticket TEST-exit")
      await importW03()
      const list = await call(LIST as Handler, "GET", f.ins.email)
      expect(list.body.gradedQuizzes.map((q: { kind: string }) => q.kind)).toEqual(["exit", "quiz"])
    })

    it("re-import can't change the kind either way — a new kind needs a new key", async () => {
      const exit = (await call(IMPORT as Handler, "POST", f.ins.email, { data: exitTicket })).body.gradedQuiz
      const asQuiz = { ...clone(exitTicket), kind: "quiz" }
      const r1 = await call(PUT_ONE as Handler, "PUT", f.ins.email, { data: asQuiz }, { gid: String(exit.id) })
      expect(r1.status).toBe(400)
      expect(r1.body.errors).toEqual([expect.objectContaining({ path: "kind", message: expect.stringContaining("key ใหม่") })])

      const { id } = await importW03()
      const asExit = { ...clone(w03), kind: "exit" }
      const r2 = await call(PUT_ONE as Handler, "PUT", f.ins.email, { data: asExit }, { gid: String(id) })
      expect(r2.status).toBe(400)
      expect(r2.body.errors).toEqual([expect.objectContaining({ path: "kind" })])
    })

    it("re-import with the same kind writes the next Version", async () => {
      const exit = (await call(IMPORT as Handler, "POST", f.ins.email, { data: exitTicket })).body.gradedQuiz
      const res = await call(PUT_ONE as Handler, "PUT", f.ins.email, { data: exitTicket }, { gid: String(exit.id) })
      expect(res.status).toBe(200)
      expect(res.body.gradedQuiz).toMatchObject({ kind: "exit", versionNo: 2 })
    })
  })

  describe("Milestone Check — kind check (#219)", () => {
    const check = () => ({ ...clone(exitTicket), kind: "check", key: "TEST-check" })

    it("must choose one Project Milestone of the course", async () => {
      const lab = await seedProjectMilestone(f.db, f.course, f.ins.id, { category: "lab" })
      for (const milestoneLabId of [undefined, lab, 99999]) {
        const res = await call(IMPORT as Handler, "POST", f.ins.email, { data: check(), milestoneLabId })
        expect(res.status).toBe(400)
        expect(res.body.error).toContain("Milestone")
      }
      expect((await call(LIST as Handler, "GET", f.ins.email)).body.gradedQuizzes).toEqual([])
    })

    it("imports tied to the Milestone, and a re-import keeps the tie", async () => {
      const m1 = await seedProjectMilestone(f.db, f.course, f.ins.id, { title: "M1" })
      const res = await call(IMPORT as Handler, "POST", f.ins.email, { data: check(), milestoneLabId: m1 })
      expect(res.status).toBe(201)
      expect(res.body.gradedQuiz).toMatchObject({ kind: "check", milestoneLabId: m1 })
      const { logs } = await listLogs(f.db, { page: 1, pageSize: 50 })
      expect(logs.find((l) => l.action === "graded-quiz.create")?.detail).toBe("Milestone Check TEST-check (Milestone: M1)")

      const again = await call(PUT_ONE as Handler, "PUT", f.ins.email, { data: check() }, { gid: String(res.body.gradedQuiz.id) })
      expect(again.status).toBe(200)
      expect(again.body.gradedQuiz).toMatchObject({ kind: "check", versionNo: 2, milestoneLabId: m1 })
    })

    it("a manager ties an untied check again; a TA can't; a Quiz takes none", async () => {
      const m1 = await seedProjectMilestone(f.db, f.course, f.ins.id, { title: "M1" })
      const m2 = await seedProjectMilestone(f.db, f.course, f.ins.id, { title: "M2" })
      const id = (await call(IMPORT as Handler, "POST", f.ins.email, { data: check(), milestoneLabId: m1 })).body.gradedQuiz.id
      const gid = { gid: String(id) }

      expect((await call(SET_MILESTONE as Handler, "PUT", f.ta.email, { milestoneLabId: m2 }, gid)).status).toBe(403)
      expect((await call(SET_MILESTONE as Handler, "PUT", f.ins.email, { milestoneLabId: null }, gid)).status).toBe(400)
      const res = await call(SET_MILESTONE as Handler, "PUT", f.ins.email, { milestoneLabId: m2 }, gid)
      expect(res.status).toBe(200)
      expect((await call(GET_ONE as Handler, "GET", f.ins.email, undefined, gid)).body.gradedQuiz.milestoneLabId).toBe(m2)
      const { logs } = await listLogs(f.db, { page: 1, pageSize: 50 })
      expect(logs.find((l) => l.action === "graded-quiz.milestone")?.detail).toBe("TEST-check → Milestone M2")

      const quiz = await importW03()
      const r = await call(SET_MILESTONE as Handler, "PUT", f.ins.email, { milestoneLabId: m2 }, { gid: String(quiz.id) })
      expect(r.status).toBe(400)
    })

    it("a Quiz ignores a Milestone sent with it", async () => {
      const m1 = await seedProjectMilestone(f.db, f.course, f.ins.id)
      const res = await call(IMPORT as Handler, "POST", f.ins.email, { data: w03, milestoneLabId: m1 })
      expect(res.body.gradedQuiz).toMatchObject({ kind: "quiz", milestoneLabId: null })
    })
  })

  it("preview parses without saving", async () => {
    const res = await call(PREVIEW as Handler, "POST", f.ins.email, { data: w03 })
    expect(res.status).toBe(200)
    expect(res.body.quiz.sections).toHaveLength(3)
    const list = await call(LIST as Handler, "GET", f.ins.email)
    expect(list.body.gradedQuizzes).toEqual([])
  })

  it("staff read the whole quiz, answers included", async () => {
    const { id } = await importW03()
    const res = await call(GET_ONE as Handler, "GET", f.ta.email, undefined, { gid: String(id) })
    expect(res.status).toBe(200)
    expect(res.body.gradedQuiz.content.sections[1].questions[0].choices[1]).toMatchObject({ id: "B", correct: true })
  })

  it("re-import while unlocked writes Version 2 from the new file and logs it", async () => {
    const { id } = await importW03()
    const data = clone(w03) as unknown as { title: string; timeLimitMin: number }
    data.title = "Quiz 3 (แก้)"
    data.timeLimitMin = 25
    const res = await call(PUT_ONE as Handler, "PUT", f.ins.email, { data }, { gid: String(id) })
    expect(res.status).toBe(200)
    expect(res.body.gradedQuiz).toMatchObject({ title: "Quiz 3 (แก้)", timeLimitMin: 25, versionNo: 2 })
    const { logs } = await listLogs(f.db, { page: 1, pageSize: 50 })
    expect(logs.find((l) => l.action === "graded-quiz.update")?.detail).toBe("version 2")
  })

  it("PUT changes only the Week label when no file is sent", async () => {
    const { id } = await importW03()
    const [, week2] = await listWeeks(f.db, f.course)
    const res = await call(PUT_ONE as Handler, "PUT", f.ins.email, { weekId: week2.id }, { gid: String(id) })
    expect(res.status).toBe(200)
    expect(res.body.gradedQuiz).toMatchObject({ weekId: week2.id, versionNo: 1 })
  })

  it("delete removes it and logs it", async () => {
    const { id } = await importW03()
    const res = await call(DELETE_ONE as Handler, "DELETE", f.ins.email, undefined, { gid: String(id) })
    expect(res.status).toBe(200)
    expect((await call(GET_ONE as Handler, "GET", f.ins.email, undefined, { gid: String(id) })).status).toBe(404)
    const { logs } = await listLogs(f.db, { page: 1, pageSize: 50 })
    expect(logs.map((l) => l.action)).toContain("graded-quiz.delete")
  })

  it("an id from another course is a 404", async () => {
    expect((await call(GET_ONE as Handler, "GET", f.ins.email, undefined, { gid: "999" })).status).toBe(404)
    expect((await call(GET_ONE as Handler, "GET", f.ins.email, undefined, { gid: "abc" })).status).toBe(404)
  })

  describe("rights", () => {
    it("a TA reads but can't import, preview, re-import or delete", async () => {
      const { id } = await importW03()
      expect((await call(LIST as Handler, "GET", f.ta.email)).status).toBe(200)
      expect((await call(IMPORT as Handler, "POST", f.ta.email, { data: w03 })).status).toBe(403)
      expect((await call(PREVIEW as Handler, "POST", f.ta.email, { data: w03 })).status).toBe(403)
      const gid = { gid: String(id) }
      expect((await call(PUT_ONE as Handler, "PUT", f.ta.email, { data: w03 }, gid)).status).toBe(403)
      expect((await call(DELETE_ONE as Handler, "DELETE", f.ta.email, undefined, gid)).status).toBe(403)
    })

    it("a Student sees no Graded Quiz before a Sitting Window opens (#136)", async () => {
      const { id } = await importW03()
      expect((await call(LIST as Handler, "GET", studentEmail)).body).toEqual({ gradedQuizzes: [] })
      expect((await call(GET_ONE as Handler, "GET", studentEmail, undefined, { gid: String(id) })).status).toBe(404)
    })
  })

  describe("with the Graded Quizzes Course Feature off", () => {
    it("every route 404s for everyone; switching it back on finds the quiz as it was", async () => {
      const { id } = await importW03()
      await setDisabledFeatures(f.db, f.course, ["graded-quiz"])
      const gid = { gid: String(id) }
      const admin = await createUser(f.db, { email: "admin@kmitl.ac.th", name: "Admin" })
      await assignRole(f.db, admin.id, "Admin")
      for (const email of [f.ins.email, f.ta.email, studentEmail, "admin@kmitl.ac.th"]) {
        expect((await call(LIST as Handler, "GET", email)).status).toBe(404)
        expect((await call(IMPORT as Handler, "POST", email, { data: w03 })).status).toBe(404)
        expect((await call(PREVIEW as Handler, "POST", email, { data: w03 })).status).toBe(404)
        expect((await call(GET_ONE as Handler, "GET", email, undefined, gid)).status).toBe(404)
        expect((await call(PUT_ONE as Handler, "PUT", email, { data: w03 }, gid)).status).toBe(404)
        expect((await call(DELETE_ONE as Handler, "DELETE", email, undefined, gid)).status).toBe(404)
      }
      await setDisabledFeatures(f.db, f.course, [])
      const back = await call(GET_ONE as Handler, "GET", f.ins.email, undefined, gid)
      expect(back.status).toBe(200)
      expect(back.body.gradedQuiz.title).toBe("Quiz สัปดาห์ที่ 3: Constructor, Destructor และ Exception")
    })
  })
})
