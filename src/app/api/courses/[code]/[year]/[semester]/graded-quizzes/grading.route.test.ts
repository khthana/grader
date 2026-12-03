import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { NextRequest, type NextResponse } from "next/server"
import { GET as LIST } from "./[gid]/grading/route"
import { GET as QUEUE } from "./[gid]/grading/[qid]/route"
import { PUT as REVIEW } from "./[gid]/attempts/[aid]/scores/[qid]/route"
import { GET as RESULTS } from "./[gid]/results/route"
import { GET as GET_ATTEMPT } from "./[gid]/attempt/route"
import { GET as GET_RELEASE, PUT as PUT_RELEASE } from "./[gid]/release/route"
import { courseFixture, setTestDb, sessionFor } from "@/lib/test-support/db"
import type { CourseFixture } from "@/lib/test-support/db"
import { seedStudent } from "@/lib/test-support/quiz"
import { seedAttempt, seedExitTicket, seedGradedQuiz } from "@/lib/test-support/graded-quiz"
import { saveAttemptAnswers, submitAttempt } from "@/lib/graded-quizzes/attempt-repository"
import { assignInstructor, createCourse } from "@/lib/courses/repository"
import { assignRole, createUser } from "@/lib/users/repository"
import { listLogs } from "@/lib/logs"

type Handler = (req: NextRequest, ctx: { params: Promise<never> }) => Promise<NextResponse>
type Student = { id: number; email: string }

describe("Graded Quiz short-answer review by rubric (#142)", () => {
  let f: CourseFixture
  let quizId: number
  let s1: Student
  let s2: Student
  let s3: Student
  const attemptOf = new Map<number, number>()

  async function call(handler: Handler, method: string, email: string, body?: unknown, extra: Record<string, string> = {}, query = "") {
    const r = new NextRequest(`http://localhost/api/x${query}`, {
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
  const queue = (email = f.ins.email, query = "") => call(QUEUE as Handler, "GET", email, undefined, { qid: "C3" }, query)
  const review = (s: Student, body: unknown, email = f.ta.email, qid = "C3") =>
    call(REVIEW as Handler, "PUT", email, body, { aid: String(attemptOf.get(s.id)), qid })

  async function submitted(s: Student, c3: string) {
    const a = await seedAttempt(f.db, f.course, quizId, s.id, { startedMinAgo: 5, deadlineInMs: 60_000 })
    await saveAttemptAnswers(f.db, a.id, { C3: c3, B1a: "B" })
    await submitAttempt(f.db, a.id, new Date(), "user")
    attemptOf.set(s.id, a.id)
  }

  beforeEach(async () => {
    f = await courseFixture()
    setTestDb(f.db)
    quizId = await seedGradedQuiz(f.db, f.course, f.ins.id)
    s1 = await seedStudent(f.db, f.course, "1")
    s2 = await seedStudent(f.db, f.course, "1")
    s3 = await seedStudent(f.db, f.course, "1")
    await submitted(s1, "<script>alert(1)</script> ASan ไม่ดูค่า")
    await submitted(s2, "เพราะ Valgrind")
    await submitted(s3, "") // blank → 0, not in the queue
  })
  afterEach(() => setTestDb(null))

  it("the queue: one question, every graded answer as text, no names until asked", async () => {
    const res = await queue(f.ta.email)
    expect(res.status).toBe(200)
    expect(res.body.question).toMatchObject({ id: "C3", no: 5, points: 1 })
    expect(res.body.question.rubric.map((r: { id: string }) => r.id)).toEqual(["r1", "r2"])
    expect(res.body.question.sample).not.toBe("")
    expect(res.body).toMatchObject({ total: 2, remaining: 2 })
    expect(res.body.items[0].answer).toBe("<script>alert(1)</script> ASan ไม่ดูค่า")
    expect(JSON.stringify(res.body)).not.toMatch(/userId|idCode/)

    const named = await queue(f.ta.email, "?names=1")
    expect(named.body.items.map((i: { student: { userId: number } }) => i.student.userId)).toEqual([s1.id, s2.id])
  })

  it("X3: an Exit Ticket's short answers never reach the queue, and release has nothing to warn about (#195)", async () => {
    quizId = await seedExitTicket(f.db, f.course, f.ins.id)
    const a = await seedAttempt(f.db, f.course, quizId, s1.id, { startedMinAgo: 5, deadlineInMs: 60_000 })
    await saveAttemptAnswers(f.db, a.id, { E1: "B", E2: "อ่านค่าที่ไม่ได้กำหนด" })
    await submitAttempt(f.db, a.id, new Date(), "user")

    expect((await call(LIST as Handler, "GET", f.ins.email)).body.questions).toEqual([])
    expect((await call(QUEUE as Handler, "GET", f.ins.email, undefined, { qid: "E2" })).status).toBe(404)
    expect((await call(GET_RELEASE as Handler, "GET", f.ins.email)).body.warnings).toEqual([])
    attemptOf.set(s1.id, a.id)
    expect((await review(s1, { rubricIds: ["r1"] }, f.ins.email, "E2")).status).toBe(404)
  })

  it("the question picker counts what is left per short question", async () => {
    const res = await call(LIST as Handler, "GET", f.ins.email)
    expect(res.status).toBe(200)
    expect(res.body.questions).toMatchObject([{ id: "C3", no: 5, total: 2, remaining: 2 }])
  })

  it("a TA ticks the rubric: the score is its sum, recorded with who reviewed; the counter drops", async () => {
    const res = await review(s1, { rubricIds: ["r1"], comment: "ขาดวิธีแก้" })
    expect(res.status).toBe(200)
    expect(res.body.score).toMatchObject({ questionId: "C3", points: 0.5, review: { rubricIds: ["r1"], comment: "ขาดวิธีแก้" } })
    expect(res.body.score.review.reviewer.id).toBe(f.ta.id)

    const q = (await queue()).body
    expect(q.remaining).toBe(1)
    expect(q.items[0]).toMatchObject({ points: 0.5, review: { reviewer: { id: f.ta.id } } })
    // The results table counts it; reviewing again replaces it.
    await review(s1, { rubricIds: ["r1", "r2"] })
    const row = (await call(RESULTS as Handler, "GET", f.ins.email)).body.rows.find((r: { userId: number }) => r.userId === s1.id)
    expect(row.scores.C3).toBe(1)

    const { logs } = await listLogs(f.db, { page: 1, pageSize: 50 })
    expect(logs.find((l) => l.action === "graded-quiz.score")?.detail).toMatch(/^ตรวจ C3 .*1\/1/)
  })

  it("other points need a reason", async () => {
    expect((await review(s1, { rubricIds: ["r1"], points: 0.75 })).status).toBe(400)
    const res = await review(s1, { rubricIds: ["r1"], points: 0.75, reason: "อธิบายถูกคนละแบบ" })
    expect(res.status).toBe(200)
    expect(res.body.score.points).toBe(0.75)
  })

  it("only course staff: a Student 403, another course's staff 403, an unknown question or attempt 404", async () => {
    expect((await queue(s1.email)).status).toBe(403)
    expect((await review(s1, { rubricIds: [] }, s1.email)).status).toBe(403)
    const outsider = await createUser(f.db, { email: "other-ins@kmitl.ac.th", name: "Other" })
    await assignRole(f.db, outsider.id, "Instructor")
    const other = await createCourse(f.db, { code: "C02", year: 2567, semester: 1, nameTh: "อื่น", nameEn: "Other" })
    await assignInstructor(f.db, other, outsider.id)
    expect((await review(s1, { rubricIds: [] }, outsider.email)).status).toBe(403)
    expect((await review(s1, { rubricIds: [] }, f.ins.email, "Z9")).status).toBe(404)
    // An automatically scored question takes an override (#144), not a review body.
    expect((await review(s1, { rubricIds: [] }, f.ins.email, "B1a")).status).toBe(400)
    expect((await call(REVIEW as Handler, "PUT", f.ins.email, { rubricIds: [] }, { aid: "99999", qid: "C3" })).status).toBe(404)
    expect((await call(QUEUE as Handler, "GET", f.ins.email, undefined, { qid: "B1a" })).status).toBe(404)
  })

  it("an attempt still running can't be reviewed (409)", async () => {
    const s4 = await seedStudent(f.db, f.course, "1")
    const a = await seedAttempt(f.db, f.course, quizId, s4.id, { startedMinAgo: 1, deadlineInMs: 600_000 })
    const res = await call(REVIEW as Handler, "PUT", f.ins.email, { rubricIds: [] }, { aid: String(a.id), qid: "C3" })
    expect(res.status).toBe(409)
  })

  it("the release warning goes once every short answer is reviewed; the Student then sees rubric + comment", async () => {
    expect((await call(GET_RELEASE as Handler, "GET", f.ins.email)).body.warnings.join()).toContain("ยังไม่ตรวจ 2")
    await review(s1, { rubricIds: ["r1"], comment: "ขาดวิธีแก้" })
    await review(s2, { rubricIds: [] })
    expect((await call(GET_RELEASE as Handler, "GET", f.ins.email)).body.warnings).toEqual([])

    await call(PUT_RELEASE as Handler, "PUT", f.ins.email, { released: true })
    const mine = (await call(GET_ATTEMPT as Handler, "GET", s1.email)).body
    const c3 = mine.result.sections.flatMap((s: { questions: unknown[] }) => s.questions).find((q: { id: string }) => q.id === "C3")
    expect(c3).toMatchObject({ earned: 0.5, key: { type: "short", reviewed: true, comment: "ขาดวิธีแก้" } })
    expect(c3.key.rubric.map((r: { earned: boolean }) => r.earned)).toEqual([true, false])
  })
})
