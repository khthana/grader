import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { NextRequest, type NextResponse } from "next/server"
import { GET as LIST } from "./route"
import { GET as GET_ONE } from "./[gid]/route"
import { GET as GET_WINDOWS, PUT as PUT_WINDOWS } from "./[gid]/windows/route"
import { GET as GET_ATTEMPT, POST as START } from "./[gid]/attempt/route"
import { PUT as SAVE } from "./[gid]/attempt/answers/[qid]/route"
import { POST as SUBMIT } from "./[gid]/attempt/submit/route"
import { courseFixture, setDisabledFeatures, setTestDb, sessionFor } from "@/lib/test-support/db"
import type { CourseFixture } from "@/lib/test-support/db"
import { seedStudent } from "@/lib/test-support/quiz"
import {
  ACCESS_CODE,
  MINUTE,
  seedAttempt,
  seedGradedQuiz,
  setSittingWindow,
} from "@/lib/test-support/graded-quiz"
import { getCountedAttempt } from "@/lib/graded-quizzes/attempt-repository"
import { ANSWER_KEY_FIELDS } from "@/lib/graded-quizzes/student-view"
import { listLogs } from "@/lib/logs"

type Handler = (req: NextRequest, ctx: { params: Promise<never> }) => Promise<NextResponse>
type Student = { id: number; email: string }

/** Every key at every level of a JSON value. */
function allKeys(v: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(v)) v.forEach((x) => allKeys(x, out))
  else if (typeof v === "object" && v !== null) {
    for (const [k, x] of Object.entries(v)) {
      out.add(k)
      allKeys(x, out)
    }
  }
  return out
}
const expectNoAnswerKey = (body: unknown) => {
  const keys = allKeys(body)
  for (const field of ANSWER_KEY_FIELDS) expect(keys.has(field), field).toBe(false)
}

describe("Graded Quiz sittings — windows, start, autosave, submit (#136)", () => {
  let f: CourseFixture
  let quizId: number
  let s1: Student // Group 1
  let s0: Student // no Group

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
  const start = (s: Student, code: unknown = ACCESS_CODE) => call(START as Handler, "POST", s.email, { code })
  const save = (s: Student, qid: string, answer: unknown) =>
    call(SAVE as Handler, "PUT", s.email, { answer }, { qid })

  beforeEach(async () => {
    f = await courseFixture()
    setTestDb(f.db)
    quizId = await seedGradedQuiz(f.db, f.course, f.ins.id)
    s1 = await seedStudent(f.db, f.course, "1")
    s0 = await seedStudent(f.db, f.course, null)
  })
  afterEach(() => setTestDb(null))

  describe("Sitting Windows (staff)", () => {
    it("lists a row per Group, ไม่ระบุกลุ่ม last, with the time per person from the file", async () => {
      const res = await call(GET_WINDOWS as Handler, "GET", f.ta.email)
      expect(res.status).toBe(200)
      expect(res.body.groups.map((g: { label: string }) => g.label)).toEqual(["กลุ่ม 1", "ไม่ระบุกลุ่ม"])
      expect(res.body).toMatchObject({ timeLimitMin: 20, fileTimeLimitMin: 20, timeLimitOverrideMin: null })
    })

    it("opening now draws a 4-digit Access Code staff see, and logs graded-quiz.window", async () => {
      const res = await call(PUT_WINDOWS as Handler, "PUT", f.ins.email, { windows: [{ groupKey: "1", opensAt: "now" }] })
      expect(res.status).toBe(200)
      const row = res.body.groups.find((g: { groupKey: string }) => g.groupKey === "1")
      expect(row).toMatchObject({ state: "open" })
      expect(row.accessCode).toMatch(/^\d{4}$/)
      const { logs } = await listLogs(f.db, { page: 1, pageSize: 50 })
      // #200: what changed, in Thai time — a Quiz sets no close of its own
      expect(logs.find((l) => l.action === "graded-quiz.window")?.detail).toMatch(/^กลุ่ม 1: เปิด \d{1,2} \S+ \d{2} \d{2}:\d{2}$/)
    })

    it("sets the time per person, and null goes back to the file's", async () => {
      let res = await call(PUT_WINDOWS as Handler, "PUT", f.ins.email, { timeLimitMin: 30 })
      expect(res.body).toMatchObject({ timeLimitMin: 30, timeLimitOverrideMin: 30 })
      res = await call(PUT_WINDOWS as Handler, "PUT", f.ins.email, { timeLimitMin: null })
      expect(res.body).toMatchObject({ timeLimitMin: 20, timeLimitOverrideMin: null })
      expect((await call(PUT_WINDOWS as Handler, "PUT", f.ins.email, { timeLimitMin: 0 })).status).toBe(400)
    })

    it("closing now ends the running attempts of that Group there", async () => {
      await setSittingWindow(f.db, quizId, "1", "open")
      await seedAttempt(f.db, f.course, quizId, s1.id, { startedMinAgo: 1, deadlineInMs: 19 * MINUTE })
      await call(PUT_WINDOWS as Handler, "PUT", f.ins.email, { windows: [{ groupKey: "1", closesAt: "now" }] })
      const attempt = await getCountedAttempt(f.db, quizId, s1.id)
      expect(attempt!.deadlineAt.getTime()).toBeLessThanOrEqual(Date.now())
    })

    it("a TA reads the windows but cannot set them; a Student cannot read them", async () => {
      expect((await call(PUT_WINDOWS as Handler, "PUT", f.ta.email, { timeLimitMin: 30 })).status).toBe(403)
      expect((await call(GET_WINDOWS as Handler, "GET", s1.email)).status).toBe(403)
    })
  })

  describe("what a Student sees", () => {
    it("nothing before their Group's window opens — the list is empty and the quiz is not found", async () => {
      await setSittingWindow(f.db, quizId, "1", "not-open")
      await setSittingWindow(f.db, quizId, "", "open") // another Group's window doesn't count
      expect((await call(LIST as Handler, "GET", s1.email)).body.gradedQuizzes).toEqual([])
      expect((await call(GET_ONE as Handler, "GET", s1.email)).status).toBe(404)
      expect((await call(GET_ATTEMPT as Handler, "GET", s1.email)).status).toBe(404)
    })

    it("the quiz once the window opens — no content, no answer key, no Access Code", async () => {
      await setSittingWindow(f.db, quizId, "1", "open")
      const list = await call(LIST as Handler, "GET", s1.email)
      expect(list.body.gradedQuizzes).toMatchObject([{ id: quizId, status: "open", timeLimitMin: 20 }])
      const one = await call(GET_ATTEMPT as Handler, "GET", s1.email)
      expect(one.status).toBe(200)
      expect(one.body).toMatchObject({ status: "open", attempt: null, quiz: { questionCount: 5 } })
      expect(JSON.stringify(one.body)).not.toContain(ACCESS_CODE)
      expectNoAnswerKey(list.body)
      expectNoAnswerKey(one.body)
    })

    it("ไม่ระบุกลุ่ม uses the no-Group window", async () => {
      await setSittingWindow(f.db, quizId, "", "open")
      expect((await call(LIST as Handler, "GET", s0.email)).body.gradedQuizzes).toHaveLength(1)
    })

    it("ไม่ได้ทำ after the window closed with no attempt, ส่งแล้ว with one", async () => {
      await setSittingWindow(f.db, quizId, "1", "closed")
      expect((await call(LIST as Handler, "GET", s1.email)).body.gradedQuizzes[0].status).toBe("missed")
      await seedAttempt(f.db, f.course, quizId, s1.id, { startedMinAgo: 90, deadlineInMs: -70 * MINUTE })
      expect((await call(LIST as Handler, "GET", s1.email)).body.gradedQuizzes[0].status).toBe("submitted")
    })
  })

  describe("starting", () => {
    beforeEach(() => setSittingWindow(f.db, quizId, "1", "open"))

    it("with the Access Code: the clock starts now and the deadline is start + the time per person", async () => {
      const before = Date.now()
      const res = await start(s1)
      expect(res.status).toBe(201)
      const { attempt } = res.body
      expect(new Date(attempt.deadlineAt).getTime() - new Date(attempt.startedAt).getTime()).toBe(20 * MINUTE)
      expect(new Date(attempt.startedAt).getTime()).toBeGreaterThanOrEqual(before - 1000)
      expect(attempt.sections.flatMap((s: { questions: unknown[] }) => s.questions)).toHaveLength(5)
      expect(res.body.serverNow).toEqual(expect.any(String))
      expectNoAnswerKey(res.body)
    })

    it("the deadline is the window's close when that comes first", async () => {
      await call(PUT_WINDOWS as Handler, "PUT", f.ins.email, {
        windows: [{ groupKey: "1", closesAt: new Date(Date.now() + 5 * MINUTE).toISOString() }],
      })
      const { body } = await call(GET_WINDOWS as Handler, "GET", f.ins.email)
      const code = body.groups.find((g: { groupKey: string }) => g.groupKey === "1").accessCode
      const res = await start(s1, code)
      const left = new Date(res.body.attempt.deadlineAt).getTime() - Date.now()
      expect(left).toBeLessThanOrEqual(5 * MINUTE)
      expect(left).toBeGreaterThan(4 * MINUTE)
    })

    it("refuses a wrong code, and starts nothing", async () => {
      const res = await start(s1, "0000")
      expect(res.status).toBe(403)
      expect(res.body.reason).toBe("wrong-code")
      expect(await getCountedAttempt(f.db, quizId, s1.id)).toBeNull()
    })

    it("starting again returns the same attempt", async () => {
      const first = await start(s1)
      const again = await start(s1)
      expect(again.status).toBe(200)
      expect(again.body.attempt.startedAt).toBe(first.body.attempt.startedAt)
    })

    it("draws the Variant and orders once at the start — every reopening shows the same (#138)", async () => {
      type Shown = { id: string; code: string | null; choices?: { id: string }[] }
      const shown = (body: { attempt: { sections: { questions: Shown[] }[] } }) =>
        body.attempt.sections.map((sec) => sec.questions.map((q) => [q.id, q.code, q.choices?.map((c) => c.id)]))
      const first = await start(s1)
      const stored = await getCountedAttempt(f.db, quizId, s1.id)
      expect(["v1", "v2"]).toContain(stored?.variantMap.A1)
      expect([...(stored?.choiceOrder.B1a ?? [])].sort()).toEqual(["A", "B", "C", "D"])
      for (let i = 0; i < 3; i++) {
        expect(shown((await call(GET_ATTEMPT as Handler, "GET", s1.email)).body)).toEqual(shown(first.body))
        expect(shown((await start(s1)).body)).toEqual(shown(first.body))
      }
      const b1a = first.body.attempt.sections[1].questions.find((q: { id: string }) => q.id === "B1a")
      expect(b1a.choices.map((c: { id: string }) => c.id)).toEqual(stored?.choiceOrder.B1a)
    })

    it("refuses once the window has closed", async () => {
      await setSittingWindow(f.db, quizId, "1", "closed")
      expect((await start(s1)).status).toBe(403)
    })

    it("staff get 403 — they use the preview", async () => {
      expect((await call(START as Handler, "POST", f.ins.email, { code: ACCESS_CODE })).status).toBe(403)
      expect((await call(GET_ATTEMPT as Handler, "GET", f.ta.email)).status).toBe(403)
    })
  })

  describe("autosave", () => {
    beforeEach(() => setSittingWindow(f.db, quizId, "1", "open"))

    it("saves each question's answer and returns it on reopening", async () => {
      await start(s1)
      expect((await save(s1, "B1a", "B")).status).toBe(200)
      expect((await save(s1, "B1b", { w: "-Wreorder", fix: "n*10" })).status).toBe(200)
      expect((await save(s1, "A1", "+a\n+b\n")).status).toBe(200)
      const res = await call(GET_ATTEMPT as Handler, "GET", s1.email)
      expect(res.body.attempt.responses).toEqual({ B1a: "B", B1b: { w: "-Wreorder", fix: "n*10" }, A1: "+a\n+b\n" })
      expectNoAnswerKey(res.body)
    })

    it("null clears an answer; a bad answer or unknown question is a 400 / 404", async () => {
      await start(s1)
      await save(s1, "B1a", "B")
      await save(s1, "B1a", null)
      expect((await call(GET_ATTEMPT as Handler, "GET", s1.email)).body.attempt.responses).toEqual({})
      expect((await save(s1, "B1a", "Z")).status).toBe(400)
      expect((await save(s1, "nope", "B")).status).toBe(404)
    })

    it("refuses before the attempt is started", async () => {
      expect((await save(s1, "B1a", "B")).status).toBe(403)
    })

    it("accepts a save within 10 seconds after the deadline", async () => {
      await seedAttempt(f.db, f.course, quizId, s1.id, { startedMinAgo: 20, deadlineInMs: -5000 })
      expect((await save(s1, "B1a", "B")).status).toBe(200)
    })

    it("refuses a save more than 10 seconds after the deadline", async () => {
      await seedAttempt(f.db, f.course, quizId, s1.id, { startedMinAgo: 20, deadlineInMs: -11_000 })
      expect((await save(s1, "B1a", "B")).status).toBe(403)
    })

    it("keeps saving a running attempt when staff move the window's open later — its deadline governs", async () => {
      await start(s1)
      await setSittingWindow(f.db, quizId, "1", "not-open")
      expect((await save(s1, "B1a", "B")).status).toBe(200)
    })
  })

  describe("submitting", () => {
    beforeEach(() => setSittingWindow(f.db, quizId, "1", "open"))

    it("submits with the reason user — even with questions unanswered — and shows only that", async () => {
      await start(s1)
      await save(s1, "B1a", "B")
      const res = await call(SUBMIT as Handler, "POST", s1.email)
      expect(res.status).toBe(200)
      expect(res.body.attempt).toMatchObject({ submitted: true, submitReason: "user", sections: [], responses: {} })
      expect(res.body.status).toBe("submitted")
      const stored = await getCountedAttempt(f.db, quizId, s1.id)
      expect(stored).toMatchObject({ submitReason: "user", answers: { B1a: "B" } })
      expect((await save(s1, "B1a", "A")).status).toBe(403)
    })

    it("a timed-out attempt is submitted automatically with its last answers (timeout), written down on read", async () => {
      const a = await seedAttempt(f.db, f.course, quizId, s1.id, { startedMinAgo: 1, deadlineInMs: 60_000 })
      await save(s1, "B1a", "B")
      await f.db.query(`UPDATE graded_attempts SET deadline_at = $2 WHERE id = $1::int`, [a.id, new Date(Date.now() - 20_000)])
      const res = await call(GET_ATTEMPT as Handler, "GET", s1.email)
      expect(res.body.attempt).toMatchObject({ submitted: true, submitReason: "timeout" })
      const stored = await getCountedAttempt(f.db, quizId, s1.id)
      expect(stored).toMatchObject({ submitReason: "timeout", answers: { B1a: "B" } })
    })

    it("the browser's countdown running out submits as a timeout even if it lands a moment early", async () => {
      await seedAttempt(f.db, f.course, quizId, s1.id, { startedMinAgo: 20, deadlineInMs: 500 })
      const res = await call(SUBMIT as Handler, "POST", s1.email, { clockRanOut: true })
      expect(res.body.attempt).toMatchObject({ submitted: true, submitReason: "timeout" })
    })

    it("refuses before the attempt is started", async () => {
      expect((await call(SUBMIT as Handler, "POST", s1.email)).status).toBe(403)
    })
  })

  it("every sitting route 404s with the Graded Quizzes Course Feature off", async () => {
    await setSittingWindow(f.db, quizId, "1", "open")
    await setDisabledFeatures(f.db, f.course, ["graded-quiz"])
    expect((await call(GET_WINDOWS as Handler, "GET", f.ins.email)).status).toBe(404)
    expect((await call(PUT_WINDOWS as Handler, "PUT", f.ins.email, { timeLimitMin: 30 })).status).toBe(404)
    expect((await call(GET_ATTEMPT as Handler, "GET", s1.email)).status).toBe(404)
    expect((await start(s1)).status).toBe(404)
    expect((await save(s1, "B1a", "B")).status).toBe(404)
    expect((await call(SUBMIT as Handler, "POST", s1.email)).status).toBe(404)
  })
})
