import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { NextRequest, type NextResponse } from "next/server"
import { GET as GET_ATTEMPT, POST as START } from "./[gid]/attempt/route"
import { POST as SUBMIT } from "./[gid]/attempt/submit/route"
import { GET as LIVE } from "./[gid]/live/route"
import { PUT as PUT_WINDOWS } from "./[gid]/windows/route"
import { POST as CLEAR } from "./[gid]/lockouts/[userId]/clear/route"
import { courseFixture, setTestDb, sessionFor } from "@/lib/test-support/db"
import type { CourseFixture } from "@/lib/test-support/db"
import { seedStudent } from "@/lib/test-support/quiz"
import { ACCESS_CODE, seedGradedQuiz, setSittingWindow } from "@/lib/test-support/graded-quiz"
import { listLogs } from "@/lib/logs"

type Handler = (req: NextRequest, ctx: { params: Promise<never> }) => Promise<NextResponse>
type Student = { id: number; email: string }

describe("Graded Quiz Access Code lockout + live view (#137)", () => {
  let f: CourseFixture
  let quizId: number
  let s1: Student // Group 1
  let s2: Student // Group 1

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
  const start = (s: Student, code: string) => call(START as Handler, "POST", s.email, { code })
  const clear = (email: string, s: Student) => call(CLEAR as Handler, "POST", email, undefined, { userId: String(s.id) })
  const live = (email: string) => call(LIVE as Handler, "GET", email)
  const wrongCodeEvents = async (s: Student) =>
    // No read interface for Attempt Events until #139 — read the table.
    (
      await f.db.query(`SELECT detail FROM graded_attempt_events WHERE user_id = $1::int AND kind = 'wrong_code'`, [
        s.id,
      ])
    ).rows

  beforeEach(async () => {
    f = await courseFixture()
    setTestDb(f.db)
    quizId = await seedGradedQuiz(f.db, f.course, f.ins.id)
    s1 = await seedStudent(f.db, f.course, "1")
    s2 = await seedStudent(f.db, f.course, "1")
    await setSittingWindow(f.db, quizId, "1", "open")
  })
  afterEach(() => setTestDb(null))

  describe("wrong codes", () => {
    it("counts each wrong code as a wrong_code Attempt Event and tells the Student how many tries are left", async () => {
      let res = await start(s1, "0000")
      expect(res).toMatchObject({ status: 403, body: { reason: "wrong-code", triesLeft: 4 } })
      res = await start(s1, "1111")
      expect(res.body).toMatchObject({ reason: "wrong-code", triesLeft: 3 })
      expect(await wrongCodeEvents(s1)).toHaveLength(2)
      const sitting = await call(GET_ATTEMPT as Handler, "GET", s1.email)
      expect(sitting.body.code).toEqual({ wrongCount: 2, triesLeft: 3, locked: false })
    })

    it("locks at the fifth wrong code — even the right code cannot start then", async () => {
      for (let i = 0; i < 4; i++) await start(s1, "0000")
      const fifth = await start(s1, "0000")
      expect(fifth).toMatchObject({ status: 403, body: { reason: "locked", triesLeft: 0 } })
      expect(fifth.body.error).toContain("ติดต่อผู้สอน")
      const right = await start(s1, ACCESS_CODE)
      expect(right).toMatchObject({ status: 403, body: { reason: "locked" } })
      expect((await call(GET_ATTEMPT as Handler, "GET", s1.email)).body).toMatchObject({
        attempt: null,
        code: { wrongCount: 5, triesLeft: 0, locked: true },
      })
    })

    it("counts each Student on their own", async () => {
      for (let i = 0; i < 5; i++) await start(s1, "0000")
      expect((await start(s2, ACCESS_CODE)).status).toBe(201)
    })

    it("starts counting again when the window opens again with a new code", async () => {
      for (let i = 0; i < 5; i++) await start(s1, "0000")
      await call(PUT_WINDOWS as Handler, "PUT", f.ins.email, { windows: [{ groupKey: "1", closesAt: "now" }] })
      const reopened = await call(PUT_WINDOWS as Handler, "PUT", f.ins.email, {
        windows: [{ groupKey: "1", opensAt: "now", closesAt: null }],
      })
      const code = reopened.body.groups.find((g: { groupKey: string }) => g.groupKey === "1").accessCode
      expect(code).not.toBe(ACCESS_CODE)
      expect((await start(s1, "0000")).body).toMatchObject({ reason: "wrong-code", triesLeft: 4 })
      expect((await start(s1, code)).status).toBe(201)
    })
  })

  describe("unlocking", () => {
    beforeEach(async () => {
      for (let i = 0; i < 5; i++) await start(s1, "0000")
    })

    it("staff see who is locked out; a manager unlocks them (logged) and they can start", async () => {
      const before = await live(f.ta.email)
      expect(before.body.lockouts).toEqual([expect.objectContaining({ userId: s1.id, groupLabel: "กลุ่ม 1", wrongCount: 5 })])

      const res = await clear(f.ins.email, s1)
      expect(res.status).toBe(200)
      expect((await live(f.ins.email)).body.lockouts).toEqual([])
      const { logs } = await listLogs(f.db, { page: 1, pageSize: 50 })
      expect(logs.find((l) => l.action === "graded-quiz.unlock")).toMatchObject({ targetId: quizId })

      expect((await call(GET_ATTEMPT as Handler, "GET", s1.email)).body.code).toEqual({ wrongCount: 0, triesLeft: 5, locked: false })
      expect((await start(s1, ACCESS_CODE)).status).toBe(201)
    })

    it("a TA cannot unlock; a Student cannot read the live view", async () => {
      expect((await clear(f.ta.email, s1)).status).toBe(403)
      expect((await live(s2.email)).status).toBe(403)
    })

    it("unlocking someone who is not locked out is a 404", async () => {
      expect((await clear(f.ins.email, s2)).status).toBe(404)
    })
  })

  describe("live view", () => {
    it("shows each Group's open code and how many started / are working / submitted", async () => {
      await start(s1, ACCESS_CODE)
      await start(s2, ACCESS_CODE)
      await call(SUBMIT as Handler, "POST", s2.email)
      const res = await live(f.ins.email)
      expect(res.status).toBe(200)
      expect(res.body.groups.find((g: { groupKey: string }) => g.groupKey === "1")).toMatchObject({
        state: "open",
        accessCode: ACCESS_CODE,
        enrolled: 2,
        started: 2,
        inProgress: 1,
        submitted: 1,
      })
    })

    it.each(["not-open", "closed"] as const)("shows no code while the window is %s", async (phase) => {
      await setSittingWindow(f.db, quizId, "1", phase)
      const g = (await live(f.ins.email)).body.groups.find((x: { groupKey: string }) => x.groupKey === "1")
      expect(g).toMatchObject({ state: phase, accessCode: null })
    })

    it("lists only Students locked out of a window that is open now", async () => {
      for (let i = 0; i < 5; i++) await start(s1, "0000")
      await setSittingWindow(f.db, quizId, "1", "closed")
      expect((await live(f.ins.email)).body.lockouts).toEqual([])
    })
  })
})
