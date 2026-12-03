// Reset (ล้างการทดสอบ) a Graded Quiz (#205): back to just after import.
import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { NextRequest, type NextResponse } from "next/server"
import { GET as SUMMARY, POST as RESET } from "./[gid]/reset/route"
import { POST as START } from "./[gid]/attempt/route"
import { POST as SUBMIT } from "./[gid]/attempt/submit/route"
import { courseFixture, setTestDb, sessionFor, type CourseFixture } from "@/lib/test-support/db"
import { seedStudent } from "@/lib/test-support/quiz"
import { ACCESS_CODE, MINUTE, seedAttempt, seedExitTicket, seedGradedQuiz, setSittingWindow } from "@/lib/test-support/graded-quiz"
import { listLogs } from "@/lib/logs"
import { saveMakeup } from "@/lib/graded-quizzes/makeup-repository"
import { recordWrongCode } from "@/lib/graded-quizzes/lockout-repository"
import { setGradedQuizReleased, getGradedQuizForCourse } from "@/lib/graded-quizzes/repository"

type Handler = (req: NextRequest, ctx: { params: Promise<never> }) => Promise<NextResponse>
type Student = { id: number; email: string; name: string }

const TITLE = "Exit Ticket ทดสอบ"

describe("Reset a Graded Quiz (#205)", () => {
  let f: CourseFixture
  let quizId: number
  let s1: Student
  let s2: Student

  async function call(handler: Handler, method: string, email: string, body?: unknown) {
    const r = new NextRequest("http://localhost/api/x", { method, body: body === undefined ? undefined : JSON.stringify(body) })
    r.cookies.set("session", sessionFor(email))
    const res = await handler(r, {
      params: Promise.resolve({
        code: f.course.code,
        year: String(f.course.year),
        semester: String(f.course.semester),
        gid: String(quizId),
      }) as Promise<never>,
    })
    return { status: res.status, body: await res.json() }
  }
  const reset = (body: unknown = {}, email = f.ins.email) => call(RESET as Handler, "POST", email, body)
  const summary = (email = f.ins.email) => call(SUMMARY as Handler, "GET", email)
  const count = async (table: string, where = "graded_quiz_id = $1::int") =>
    Number((await f.db.query(`SELECT COUNT(*)::int AS n FROM ${table} WHERE ${where}`, [quizId])).rows[0].n)
  const ofQuizAttempts = "attempt_id IN (SELECT id FROM graded_attempts WHERE graded_quiz_id = $1::int)"

  /** A Student sits and submits from the open window. */
  async function sit(s: Student) {
    expect((await call(START as Handler, "POST", s.email, { code: ACCESS_CODE })).status).toBe(201)
    expect((await call(SUBMIT as Handler, "POST", s.email, {})).status).toBe(200)
  }

  beforeEach(async () => {
    f = await courseFixture()
    setTestDb(f.db)
    quizId = await seedExitTicket(f.db, f.course, f.ins.id)
    s1 = await seedStudent(f.db, f.course, "1")
    s2 = await seedStudent(f.db, f.course, "1")
    await setSittingWindow(f.db, quizId, "1", "open")
  })
  afterEach(() => setTestDb(null))

  it("with nobody's attempt: a plain reset — windows unscheduled, Make-ups and lockouts gone, content kept", async () => {
    const now = Date.now()
    await saveMakeup(
      f.db,
      quizId,
      s2.id,
      { opensAt: new Date(now), closesAt: new Date(now + 60 * MINUTE), accessCode: "1111", reason: "ป่วย" },
      { by: f.ins.id, at: new Date(now) }
    )
    await recordWrongCode(f.db, { gradedQuizId: quizId, userId: s1.id, accessCode: ACCESS_CODE, typed: "0000", at: new Date(now) })

    expect(await summary()).toMatchObject({ status: 200, body: { title: TITLE, released: false, students: [] } })
    const res = await reset()
    expect(res.status).toBe(200)
    expect(await count("graded_quiz_windows")).toBe(0)
    expect(await count("graded_quiz_makeups")).toBe(0)
    expect(await count("graded_code_lockouts")).toBe(0)
    expect(await count("graded_attempt_events")).toBe(0)
    const quiz = await getGradedQuizForCourse(f.db, f.course, quizId)
    expect(quiz?.title).toBe(TITLE)
    expect(quiz?.versionNo).toBe(1)
  })

  describe("once Students have attempts", () => {
    beforeEach(async () => {
      await sit(s1)
      await sit(s2)
    })

    it("the summary names who would lose their work", async () => {
      const res = await summary()
      expect(res.body.students).toEqual([s1.name, s2.name].sort())
    })

    it("no title, or a wrong one → 409 with the names, nothing deleted", async () => {
      for (const body of [{}, { confirmTitle: "Exit" }]) {
        const res = await reset(body)
        expect(res.status).toBe(409)
        expect(res.body.students).toHaveLength(2)
      }
      expect(await count("graded_attempts")).toBe(2)
    })

    it("the title typed → every attempt deleted with its scores, history and events", async () => {
      expect(await count("graded_attempt_scores", ofQuizAttempts)).toBeGreaterThan(0)
      // A regrade's history row (no route makes one for an Exit Ticket — seeded directly).
      await f.db.query(
        `INSERT INTO graded_score_history (attempt_id, question_id, version_id, max_points)
         SELECT id, 'q1', version_id, 1 FROM graded_attempts WHERE graded_quiz_id = $1::int AND user_id = $2::int`,
        [quizId, s1.id]
      )
      expect(await count("graded_score_history", ofQuizAttempts)).toBe(1)
      const res = await reset({ confirmTitle: TITLE })
      expect(res.status).toBe(200)
      expect(await count("graded_attempts")).toBe(0)
      expect(await count("graded_attempt_scores", ofQuizAttempts)).toBe(0)
      expect(await count("graded_score_history", ofQuizAttempts)).toBe(0)
      expect(await count("graded_attempt_events")).toBe(0)
      expect(await count("graded_quiz_windows")).toBe(0)
    })

    it("is logged naming the Students whose work was deleted", async () => {
      await reset({ confirmTitle: TITLE })
      const { logs } = await listLogs(f.db, { action: "graded-quiz.reset", page: 1, pageSize: 1 })
      expect(logs[0].detail).toContain(s1.name)
      expect(logs[0].detail).toContain(s2.name)
      expect(logs[0].targetId).toBe(quizId)
    })

    it("afterwards a Student can start again once it is reopened", async () => {
      await reset({ confirmTitle: TITLE })
      await setSittingWindow(f.db, quizId, "1", "open")
      expect((await call(START as Handler, "POST", s1.email, { code: ACCESS_CODE })).status).toBe(201)
    })

    it("refused while results are released — 409, nothing deleted", async () => {
      await setGradedQuizReleased(f.db, quizId, new Date())
      expect((await summary()).body.released).toBe(true)
      const res = await reset({ confirmTitle: TITLE })
      expect(res.status).toBe(409)
      expect(await count("graded_attempts")).toBe(2)
      expect(await count("graded_quiz_windows")).toBe(1)
    })
  })

  it("someone starts after a summary that listed nobody → the plain confirm gets 409 with their name", async () => {
    expect((await summary()).body.students).toEqual([])
    await sit(s1)
    const res = await reset({})
    expect(res.status).toBe(409)
    expect(res.body.students).toEqual([s1.name])
    expect(await count("graded_attempts")).toBe(1)
  })

  it("a Quiz (not only an Exit Ticket) resets the same way", async () => {
    quizId = await seedGradedQuiz(f.db, f.course, f.ins.id)
    await setSittingWindow(f.db, quizId, "1", "open")
    await seedAttempt(f.db, f.course, quizId, s1.id, { startedMinAgo: 1, deadlineInMs: 10 * MINUTE })
    const quiz = await getGradedQuizForCourse(f.db, f.course, quizId)
    expect((await reset({ confirmTitle: quiz?.title })).status).toBe(200)
    expect(await count("graded_attempts")).toBe(0)
    expect(await count("graded_quiz_windows")).toBe(0)
  })

  it("a TA (not a manager) can neither read nor reset — 403", async () => {
    expect((await summary(f.ta.email)).status).toBe(403)
    expect((await reset({}, f.ta.email)).status).toBe(403)
    expect(await count("graded_quiz_windows")).toBe(1)
  })
})
