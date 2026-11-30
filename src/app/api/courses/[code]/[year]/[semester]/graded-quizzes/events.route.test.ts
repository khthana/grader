import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { NextRequest, type NextResponse } from "next/server"
import { POST as START } from "./[gid]/attempt/route"
import { POST as SUBMIT } from "./[gid]/attempt/submit/route"
import { POST as EVENT } from "./[gid]/attempt/events/route"
import { GET as LIVE } from "./[gid]/live/route"
import { courseFixture, setTestDb, sessionFor } from "@/lib/test-support/db"
import type { CourseFixture } from "@/lib/test-support/db"
import { seedStudent } from "@/lib/test-support/quiz"
import { ACCESS_CODE, MINUTE, seedAttempt, seedGradedQuiz, setSittingWindow } from "@/lib/test-support/graded-quiz"

type Handler = (req: NextRequest, ctx: { params: Promise<never> }) => Promise<NextResponse>
type Student = { id: number; email: string }

describe("Graded Quiz Attempt Events — blocked paste, leaving the page (#139)", () => {
  let f: CourseFixture
  let quizId: number
  let s1: Student
  let s2: Student

  async function call(handler: Handler, method: string, email: string, body?: unknown) {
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
      }) as Promise<never>,
    })
    return { status: res.status, body: await res.json() }
  }
  const event = (s: Student, body: unknown) => call(EVENT as Handler, "POST", s.email, body)
  const start = (s: Student) => call(START as Handler, "POST", s.email, { code: ACCESS_CODE })
  const countsOf = async (s: Student) =>
    (await call(LIVE as Handler, "GET", f.ins.email)).body.events.find((e: { userId: number }) => e.userId === s.id)

  beforeEach(async () => {
    f = await courseFixture()
    setTestDb(f.db)
    quizId = await seedGradedQuiz(f.db, f.course, f.ins.id)
    s1 = await seedStudent(f.db, f.course, "1")
    s2 = await seedStudent(f.db, f.course, "1")
    await setSittingWindow(f.db, quizId, "1", "open")
  })
  afterEach(() => setTestDb(null))

  it("notes a blocked paste and leaving the page; staff see each Student's count per kind", async () => {
    await start(s1)
    expect((await event(s1, { kind: "paste_blocked", questionId: "A1" })).status).toBe(201)
    expect((await event(s1, { kind: "visibility" })).status).toBe(201)
    expect((await event(s1, { kind: "visibility" })).status).toBe(201)
    expect(await countsOf(s1)).toMatchObject({
      groupLabel: "กลุ่ม 1",
      counts: { paste_blocked: 1, visibility: 2, wrong_code: 0 },
    })
    expect(await countsOf(s2)).toBeUndefined()
  })

  it("counts wrong Access Codes with the rest", async () => {
    await call(START as Handler, "POST", s2.email, { code: "0000" })
    expect((await countsOf(s2)).counts).toEqual({ paste_blocked: 0, visibility: 0, wrong_code: 1 })
  })

  it("takes events only from the Student's own attempt while it is not yet submitted", async () => {
    expect((await event(s1, { kind: "visibility" })).status).toBe(403) // not started
    await start(s1)
    await call(SUBMIT as Handler, "POST", s1.email)
    expect((await event(s1, { kind: "visibility" })).status).toBe(403) // submitted
    await seedAttempt(f.db, f.course, quizId, s2.id, { startedMinAgo: 30, deadlineInMs: -MINUTE })
    expect((await event(s2, { kind: "visibility" })).status).toBe(403) // timed out
    expect(await countsOf(s1)).toBeUndefined()
  })

  it("refuses a kind the browser may not report, or a question the quiz does not have", async () => {
    await start(s1)
    expect((await event(s1, { kind: "wrong_code" })).status).toBe(400)
    expect((await event(s1, { kind: "paste_blocked", questionId: "nope" })).status).toBe(400)
    expect(await countsOf(s1)).toBeUndefined()
  })

  it("is for Students only", async () => {
    expect((await call(EVENT as Handler, "POST", f.ins.email, { kind: "visibility" })).status).toBe(403)
  })
})
