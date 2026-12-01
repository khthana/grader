import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { NextRequest, type NextResponse } from "next/server"
import { GET as GET_ATTEMPT, POST as START } from "./[gid]/attempt/route"
import { PUT as SAVE } from "./[gid]/attempt/answers/[qid]/route"
import { POST as SUBMIT } from "./[gid]/attempt/submit/route"
import { POST as EXTEND } from "./[gid]/attempts/[aid]/extend/route"
import { POST as VOID } from "./[gid]/attempts/[aid]/void/route"
import { PUT as MAKEUP } from "./[gid]/makeups/[userId]/route"
import { GET as STUDENT } from "./[gid]/students/[userId]/route"
import { GET as RESULTS } from "./[gid]/results/route"
import { GET as GET_RELEASE, PUT as PUT_RELEASE } from "./[gid]/release/route"
import { PUT as PUT_WINDOWS } from "./[gid]/windows/route"
import { PUT as SCORE } from "./[gid]/attempts/[aid]/scores/[qid]/route"
import { courseFixture, setTestDb, sessionFor } from "@/lib/test-support/db"
import type { CourseFixture } from "@/lib/test-support/db"
import { seedStudent } from "@/lib/test-support/quiz"
import { ACCESS_CODE, MINUTE, seedAttempt, seedGradedQuiz, setSittingWindow } from "@/lib/test-support/graded-quiz"
import { saveAttemptAnswers } from "@/lib/graded-quizzes/attempt-repository"
import { regradeQuiz, saveShortReview } from "@/lib/graded-quizzes/grading-repository"
import { addGradedQuizVersion, getGradedQuizForCourse } from "@/lib/graded-quizzes/repository"
import { PASSED } from "@/lib/test-support/graded-quiz"
import type { GradedQuizContent } from "@/lib/graded-quizzes/import"
import { listLogs } from "@/lib/logs"

type Handler = (req: NextRequest, ctx: { params: Promise<never> }) => Promise<NextResponse>
type Student = { id: number; email: string }

describe("Graded Quiz Extend, Void and Make-up Sitting (#143)", () => {
  let f: CourseFixture
  let quizId: number
  let s1: Student
  let s2: Student

  async function call(handler: Handler, method: string, email: string, body?: unknown, extra: Record<string, string> = {}) {
    const r = new NextRequest("http://localhost/api/x", {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    r.cookies.set("session", sessionFor(email))
    const res = await handler(r, {
      params: Promise.resolve({
        code: f.course.code,
        year: String(f.course.year),
        semester: String(f.course.semester),
        gid: String(quizId),
        ...extra,
      }) as Promise<never>,
    })
    return { status: res.status, body: await res.json() }
  }
  const sit = (s: Student) => call(GET_ATTEMPT as Handler, "GET", s.email)
  const extend = (aid: number, body: unknown, email = f.ins.email) =>
    call(EXTEND as Handler, "POST", email, body, { aid: String(aid) })
  const voidIt = (aid: number, body: unknown, email = f.ins.email) =>
    call(VOID as Handler, "POST", email, body, { aid: String(aid) })
  const makeup = (s: Student, body: unknown, email = f.ins.email) =>
    call(MAKEUP as Handler, "PUT", email, body, { userId: String(s.id) })
  const student = (s: Student, email = f.ins.email) => call(STUDENT as Handler, "GET", email, undefined, { userId: String(s.id) })
  const logs = async (action: string) => (await listLogs(f.db, { page: 1, pageSize: 50 })).logs.filter((l) => l.action === action)
  const inAnHour = () => new Date(Date.now() + 60 * MINUTE).toISOString()

  beforeEach(async () => {
    f = await courseFixture()
    setTestDb(f.db)
    quizId = await seedGradedQuiz(f.db, f.course, f.ins.id)
    s1 = await seedStudent(f.db, f.course, "1")
    s2 = await seedStudent(f.db, f.course, "1")
    await setSittingWindow(f.db, quizId, "1", "open")
  })
  afterEach(() => setTestDb(null))

  describe("Extend", () => {
    it("reopens a timed-out attempt with every answer kept, until the new deadline", async () => {
      const a = await seedAttempt(f.db, f.course, quizId, s1.id, { startedMinAgo: 30, deadlineInMs: -MINUTE })
      await saveAttemptAnswers(f.db, a.id, { B1a: "B" })
      expect((await sit(s1)).body).toMatchObject({ status: "submitted" }) // sealed + graded on this read

      const res = await extend(a.id, { minutes: 10 })
      expect(res.status).toBe(200)
      const after = (await sit(s1)).body
      expect(after).toMatchObject({ status: "in-progress", attempt: { submitted: false, responses: { B1a: "B" } } })
      const deadline = new Date(after.attempt.deadlineAt).getTime()
      expect(deadline).toBeGreaterThan(Date.now() + 9 * MINUTE)
      expect(deadline).toBeLessThanOrEqual(Date.now() + 10 * MINUTE)
      // Not graded any more — it will be when it ends; staff see no scores meanwhile.
      expect((await student(s1)).body.attempts[0]).toMatchObject({ status: "in-progress", result: null })
      // The Student saves and submits again.
      expect((await call(SAVE as Handler, "PUT", s1.email, { answer: "A" }, { qid: "B2" })).status).toBe(200)
      expect((await call(SUBMIT as Handler, "POST", s1.email, {})).status).toBe(200)

      const [log] = await logs("graded-quiz.extend")
      expect(log.detail).toMatch(/ต่อเวลา 10 นาที/)
    })

    it("a window's close no longer cuts an extended attempt short", async () => {
      const a = await seedAttempt(f.db, f.course, quizId, s1.id, { startedMinAgo: 5, deadlineInMs: 10 * MINUTE })
      await extend(a.id, { minutes: 15 })
      await call(PUT_WINDOWS as Handler, "PUT", f.ins.email, { windows: [{ groupKey: "1", closesAt: "now" }] })
      expect((await sit(s1)).body).toMatchObject({ status: "in-progress" })
    })

    it("refuses an attempt the Student submitted (409), bad minutes (400), an unknown attempt (404) and non-managers", async () => {
      await call(START as Handler, "POST", s1.email, { code: ACCESS_CODE })
      const aid = (await student(s1)).body.attempts[0].id
      expect((await extend(aid, { minutes: 0 })).status).toBe(400)
      expect((await extend(aid, { minutes: 5 }, f.ta.email)).status).toBe(403)
      expect((await extend(aid, { minutes: 5 }, s1.email)).status).toBe(403)
      expect((await extend(aid + 999, { minutes: 5 })).status).toBe(404)
      await call(SUBMIT as Handler, "POST", s1.email, {})
      expect((await extend(aid, { minutes: 5 })).status).toBe(409)
    })

    it("is refused (409) once results are released — the Student has seen the key", async () => {
      await call(START as Handler, "POST", s1.email, { code: ACCESS_CODE })
      const aid = (await student(s1)).body.attempts[0].id
      await call(PUT_RELEASE as Handler, "PUT", f.ins.email, { released: true })
      const res = await extend(aid, { minutes: 5 })
      expect(res.status).toBe(409)
      expect(res.body.error).toMatch(/ประกาศผล/)
    })
  })

  // #149: Extend keeps what staff did on a question whose answer the Student
  // didn't change; a changed one is scored afresh and the cleared review /
  // override goes to the score history.
  describe("Extend keeps staff's scores", () => {
    const score = (aid: number, qid: string, body: unknown) =>
      call(SCORE as Handler, "PUT", f.ins.email, body, { aid: String(aid), qid })
    const save = (qid: string, answer: unknown) => call(SAVE as Handler, "PUT", s1.email, { answer }, { qid })

    /** A timed-out attempt (B2 wrong, C3 answered) with an override on B2 and a review of C3, then extended. */
    async function reviewedThenExtended() {
      const a = await seedAttempt(f.db, f.course, quizId, s1.id, { startedMinAgo: 30, deadlineInMs: -MINUTE })
      await saveAttemptAnswers(f.db, a.id, { B2: "B", C3: "ASan ไม่ติดตามค่า" })
      await sit(s1) // sealed + graded
      expect((await score(a.id, "B2", { points: 1, reason: "ข้อนี้กำกวม" })).status).toBe(200)
      expect((await score(a.id, "C3", { rubricIds: ["r1"], comment: "ขาดวิธีแก้" })).status).toBe(200)
      expect((await extend(a.id, { minutes: 10 })).status).toBe(200)
      return a
    }
    const questions = async () => {
      const [attempt] = (await student(s1)).body.attempts
      const byId = new Map<string, Record<string, unknown>>()
      for (const sec of attempt.result.sections) for (const q of sec.questions) byId.set(q.id, q)
      return { attempt, byId }
    }

    it("while reopened, the kept scores are nobody's to read or review", async () => {
      const a = await reviewedThenExtended()
      expect((await student(s1)).body.attempts[0].result).toBeNull()
      expect((await score(a.id, "C3", { rubricIds: ["r1", "r2"] })).status).toBe(409)
      // nor written past the route's check (a review racing the Extend)
      const review = { rubricIds: ["r1", "r2"], points: 1, reason: "", comment: "" }
      expect(await saveShortReview(f.db, { attemptId: a.id, questionId: "C3" }, review, f.ins.id, new Date())).toBe(false)
    })

    it("the extended deadline passing grades it the same way — no submit needed", async () => {
      const a = await reviewedThenExtended()
      expect((await save("C3", "ASan ไม่ติดตามค่า  ")).status).toBe(200) // only trailing spaces
      await f.db.query(`UPDATE graded_attempts SET deadline_at = $2 WHERE id = $1::int`, [a.id, new Date(Date.now() - MINUTE)])
      expect((await sit(s1)).body).toMatchObject({ status: "submitted" })

      const { attempt, byId } = await questions()
      expect(byId.get("B2")).toMatchObject({ earned: 1, overridden: true })
      expect(byId.get("C3")).toMatchObject({ earned: 0.5, key: { reviewed: true } })
      expect(attempt.history).toEqual([])
    })

    it("a fill answer saved again in another key order is the same answer", async () => {
      const a = await seedAttempt(f.db, f.course, quizId, s1.id, { startedMinAgo: 30, deadlineInMs: -MINUTE })
      await saveAttemptAnswers(f.db, a.id, { B1b: { w: "-Wshadow", fix: "n*10" } })
      await sit(s1)
      expect((await score(a.id, "B1b", { points: 1, reason: "ยอมรับ -Wshadow" })).status).toBe(200)
      await extend(a.id, { minutes: 10 })
      expect((await save("B1b", { fix: "n*10", w: "-Wshadow" })).status).toBe(200)
      expect((await call(SUBMIT as Handler, "POST", s1.email, {})).status).toBe(200)

      const { byId } = await questions()
      expect(byId.get("B1b")).toMatchObject({ earned: 1, overridden: true })
    })

    it("a regrade while it is reopened is still in the history when it is graded on the new Version", async () => {
      const a = await seedAttempt(f.db, f.course, quizId, s1.id, { startedMinAgo: 30, deadlineInMs: -MINUTE })
      await saveAttemptAnswers(f.db, a.id, { B2: "B" })
      await sit(s1) // B2 wrong: 0
      await extend(a.id, { minutes: 10 })
      // a re-import makes B is the correct choice of B2
      const quiz = (await getGradedQuizForCourse(f.db, f.course, quizId))!
      const content = structuredClone(quiz.content) as GradedQuizContent
      for (const q of content.sections.flatMap((s) => s.questions)) {
        if (q.id === "B2" && q.type === "mcq") for (const c of q.choices) c.correct = c.id === "B"
      }
      const version = await addGradedQuizVersion(f.db, quizId, { weekId: null, content, createdBy: f.ins.id, verification: PASSED })
      await regradeQuiz(f.db, quizId, { id: version.versionId, content }, f.ins.id, new Date())
      expect((await call(SUBMIT as Handler, "POST", s1.email, {})).status).toBe(200)

      const { attempt, byId } = await questions()
      expect(byId.get("B2")).toMatchObject({ earned: 1 })
      expect(attempt.history).toEqual([
        expect.objectContaining({ questionId: "B2", cause: "regrade", versionNo: 1, points: 0, review: null, override: null }),
      ])
    })

    it("answers unchanged → the override and the review stand, nothing in the history", async () => {
      await reviewedThenExtended()
      expect((await call(SUBMIT as Handler, "POST", s1.email, {})).status).toBe(200)

      const { attempt, byId } = await questions()
      expect(byId.get("B2")).toMatchObject({ earned: 1, overridden: true })
      expect(byId.get("C3")).toMatchObject({ earned: 0.5, key: { reviewed: true, comment: "ขาดวิธีแก้" } })
      expect(attempt.history).toEqual([])
    })

    it("a changed answer is scored afresh; its cleared review / override goes to the history", async () => {
      await reviewedThenExtended()
      expect((await save("B2", "C")).status).toBe(200)
      expect((await save("C3", "ASan ไม่ติดตามค่า ใช้ Valgrind")).status).toBe(200)
      expect((await call(SUBMIT as Handler, "POST", s1.email, {})).status).toBe(200)

      const { attempt, byId } = await questions()
      expect(byId.get("B2")).toMatchObject({ earned: 0, overridden: false })
      expect(byId.get("C3")).toMatchObject({ earned: null, key: { reviewed: false } })
      expect(attempt.history).toEqual([
        expect.objectContaining({
          questionId: "B2",
          cause: "extend",
          points: 0,
          override: { points: 1, reason: "ข้อนี้กำกวม", by: expect.any(String) },
          review: null,
        }),
        expect.objectContaining({
          questionId: "C3",
          cause: "extend",
          points: null,
          override: null,
          review: { points: 0.5, rubricIds: ["r1"], reason: "", comment: "ขาดวิธีแก้", by: expect.any(String) },
        }),
      ])
    })

    it("only the changed question loses staff's work", async () => {
      await reviewedThenExtended()
      expect((await save("C3", "คำตอบใหม่")).status).toBe(200)
      expect((await call(SUBMIT as Handler, "POST", s1.email, {})).status).toBe(200)

      const { attempt, byId } = await questions()
      expect(byId.get("B2")).toMatchObject({ earned: 1, overridden: true })
      expect(byId.get("C3")).toMatchObject({ earned: null })
      expect(attempt.history.map((h: { questionId: string }) => h.questionId)).toEqual(["C3"])
    })
  })

  describe("Void", () => {
    it("needs a reason; keeps the attempt for staff but counts it nowhere and shows it to no Student", async () => {
      await call(START as Handler, "POST", s1.email, { code: ACCESS_CODE })
      await call(SUBMIT as Handler, "POST", s1.email, {})
      const aid = (await student(s1)).body.attempts[0].id
      expect((await voidIt(aid, { reason: " " })).status).toBe(400)
      expect((await voidIt(aid, { reason: "ป่วย" }, f.ta.email)).status).toBe(403)
      expect((await voidIt(aid, { reason: "ป่วยระหว่างสอบ" })).status).toBe(200)
      expect((await voidIt(aid, { reason: "อีกครั้ง" })).status).toBe(404)

      await call(PUT_RELEASE as Handler, "PUT", f.ins.email, { released: true })
      // The Student: no attempt, no result (their window is still open — they may sit again).
      expect((await sit(s1)).body).toMatchObject({ status: "open", attempt: null, result: null })
      // Staff: not in the scores table, still on the Student's page with the reason.
      const row = (await call(RESULTS as Handler, "GET", f.ins.email)).body.rows.find((r: { userId: number }) => r.userId === s1.id)
      expect(row).toMatchObject({ status: "not-started", earned: null })
      const page = (await student(s1)).body
      expect(page.attempts).toHaveLength(1)
      expect(page.attempts[0]).toMatchObject({ voided: { reason: "ป่วยระหว่างสอบ" }, counted: false })

      const [log] = await logs("graded-quiz.void")
      expect(log.detail).toMatch(/ป่วยระหว่างสอบ/)
    })
  })

  describe("Make-up Sitting", () => {
    it("is refused (409) while the Student has a counted attempt", async () => {
      await seedAttempt(f.db, f.course, quizId, s1.id, { startedMinAgo: 5, deadlineInMs: 10 * MINUTE })
      const res = await makeup(s1, { opensAt: "now", closesAt: inAnHour(), reason: "ขาดสอบ" })
      expect(res.status).toBe(409)
      expect(await logs("graded-quiz.makeup")).toHaveLength(0)
    })

    it("replaces the Group's window with its own times and Access Code, and draws the least-used Variant", async () => {
      // s1 sat Variant v1 in the Group window; the Group window has now closed.
      await seedAttempt(f.db, f.course, quizId, s1.id, { startedMinAgo: 30, deadlineInMs: -MINUTE })
      await setSittingWindow(f.db, quizId, "1", "closed")
      expect((await sit(s2)).body).toMatchObject({ status: "missed" })

      expect((await makeup(s2, { opensAt: "now", closesAt: inAnHour() })).status).toBe(400) // no reason
      expect((await makeup(s2, { opensAt: "now", closesAt: inAnHour(), reason: "x" }, f.ta.email)).status).toBe(403)
      const granted = await makeup(s2, { opensAt: "now", closesAt: inAnHour(), reason: "ขาดสอบ (ใบรับรองแพทย์)" })
      expect(granted.status).toBe(200)
      const code = granted.body.makeup.accessCode as string
      expect(code).toMatch(/^\d{4}$/)

      expect((await sit(s2)).body).toMatchObject({ status: "open", window: { state: "open" } })
      if (code !== ACCESS_CODE) {
        expect((await call(START as Handler, "POST", s2.email, { code: ACCESS_CODE })).body).toMatchObject({ reason: "wrong-code" })
      }
      const started = await call(START as Handler, "POST", s2.email, { code })
      expect(started.status).toBe(201)
      const page = (await student(s2)).body
      expect(page.attempts[0]).toMatchObject({ source: "makeup", variants: { A1: "v2" } })
      expect(page.makeup).toMatchObject({ accessCode: code, reason: "ขาดสอบ (ใบรับรองแพทย์)" })

      const [log] = await logs("graded-quiz.makeup")
      expect(log.detail).toMatch(/ขาดสอบ/)
    })

    it("lets a Student see the Graded Quiz once their Make-up opens, even with no Group window", async () => {
      await f.db.query(`DELETE FROM graded_quiz_windows`)
      expect((await sit(s2)).status).toBe(404)
      await makeup(s2, { opensAt: "now", closesAt: inAnHour(), reason: "ขาดสอบ" })
      expect((await sit(s2)).body).toMatchObject({ status: "open" })
    })

    it("a void then a Make-up: the Student sits again; the release warns while it is open", async () => {
      const a = await seedAttempt(f.db, f.course, quizId, s1.id, { startedMinAgo: 30, deadlineInMs: -MINUTE })
      await voidIt(a.id, { reason: "เครื่องเสีย" })
      expect((await makeup(s1, { opensAt: "now", closesAt: inAnHour(), reason: "สอบใหม่" })).status).toBe(200)
      const warnings = (await call(GET_RELEASE as Handler, "GET", f.ins.email)).body.warnings as string[]
      expect(warnings.some((w) => w.startsWith("สอบย้อนหลังของ") && w.includes("ยังเปิดอยู่"))).toBe(true)
    })

    it("404s a user who isn't enrolled", async () => {
      expect((await makeup({ id: f.ta.id, email: f.ta.email }, { opensAt: "now", closesAt: inAnHour(), reason: "x" })).status).toBe(404)
    })
  })

  describe("the staff page of one Student", () => {
    it("lists every attempt with its Variants, answers, scores and events — staff only", async () => {
      await call(START as Handler, "POST", s1.email, { code: "0000" }) // a wrong code first
      await call(START as Handler, "POST", s1.email, { code: ACCESS_CODE })
      await call(SAVE as Handler, "PUT", s1.email, { answer: "B" }, { qid: "B1a" })
      await call(SUBMIT as Handler, "POST", s1.email, {})

      const res = await student(s1, f.ta.email)
      expect(res.status).toBe(200)
      expect(res.body.student).toMatchObject({ userId: s1.id, groupLabel: "กลุ่ม 1" })
      const [a] = res.body.attempts
      expect(a).toMatchObject({ counted: true, source: "window", status: "submitted", submitReason: "user", voided: null })
      expect(Object.keys(a.variants)).toEqual(["A1"])
      expect(a.result.earned).toBeGreaterThanOrEqual(1)
      expect(res.body.events.map((e: { kind: string }) => e.kind)).toEqual(["wrong_code"])
      expect(res.body.makeup).toBeNull()

      expect((await student(s1, s1.email)).status).toBe(403)
      expect((await student({ id: f.ta.id, email: f.ta.email })).status).toBe(404)
    })
  })

  it("the database holds at most one counted attempt per Student", async () => {
    await seedAttempt(f.db, f.course, quizId, s1.id, { startedMinAgo: 5, deadlineInMs: 10 * MINUTE })
    await expect(seedAttempt(f.db, f.course, quizId, s1.id, { startedMinAgo: 1, deadlineInMs: 10 * MINUTE })).resolves.toBeTruthy() // the repository returns the one there
    await expect(
      f.db.query(
        `INSERT INTO graded_attempts (graded_quiz_id, user_id, version_id, deadline_at)
         SELECT graded_quiz_id, user_id, version_id, deadline_at FROM graded_attempts WHERE user_id = $1::int`,
        [s1.id]
      )
    ).rejects.toThrow()
  })
})
