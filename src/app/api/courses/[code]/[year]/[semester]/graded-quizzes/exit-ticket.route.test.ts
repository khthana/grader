// Running an Exit Ticket in class (#196): "เปิด" closes it 10 minutes later when
// the window has no future close; a Version not verified still can't open; a
// changed toolchain only warns (X7); no Make-up; no paste / window-switch events,
// but the 5-wrong-code lockout stays; no start after the close (X8).
import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { NextRequest, type NextResponse } from "next/server"
import { POST as START } from "./[gid]/attempt/route"
import { POST as EVENT } from "./[gid]/attempt/events/route"
import { POST as SUBMIT } from "./[gid]/attempt/submit/route"
import { PUT as PUT_WINDOWS } from "./[gid]/windows/route"
import { PUT as MAKEUP } from "./[gid]/makeups/[userId]/route"
import { GET as LIST } from "./route"
import { createCourse } from "@/lib/courses/repository"
import { createEnrollment } from "@/lib/enrollments/repository"
import { homeCards } from "@/lib/graded-quizzes/home-card"
import { courseFixture, setTestDb, sessionFor } from "@/lib/test-support/db"
import { listLogs } from "@/lib/logs"
import { logInstant } from "@/lib/windows/log-detail"
import { listSittingWindows, saveSittingWindows } from "@/lib/graded-quizzes/windows"
import type { CourseFixture } from "@/lib/test-support/db"
import { seedStudent } from "@/lib/test-support/quiz"
import {
  ACCESS_CODE,
  MINUTE,
  PASSED,
  seedExitTicket,
  seedAttempt,
  seedGradedQuiz,
  setSittingWindow,
} from "@/lib/test-support/graded-quiz"
import { setTestVerifier, type QuizVerifier, type VerifierToolchain } from "@/lib/graded-quizzes/verifier"
import type { VerifyReport } from "@/lib/graded-quizzes/verify"

type Handler = (req: NextRequest, ctx: { params: Promise<never> }) => Promise<NextResponse>
type Student = { id: number; email: string }

const FAILED: VerifyReport = { ...PASSED, status: "failed", message: "E3: ผลไม่ตรง" }
const NEW_COMPILER: VerifierToolchain = { ...PASSED.toolchain!, compiler: "g++ (Ubuntu 14.2.0) 14.2.0" }

describe("Running an Exit Ticket in class (#196)", () => {
  let f: CourseFixture
  let quizId: number
  let student: Student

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
  const putWindows = (windows: unknown[]) => call(PUT_WINDOWS as Handler, "PUT", f.ins.email, { windows })
  const group1 = (body: { groups: { groupKey: string; state: string; opensAt: string; closesAt: string | null }[] }) =>
    body.groups.find((g) => g.groupKey === "1")!
  const start = (code: string) => call(START as Handler, "POST", student.email, { code })
  /** The Exit Ticket again, with another verify outcome (the key is taken). */
  async function reseedExit(verification: VerifyReport) {
    await f.db.query(`DELETE FROM graded_quizzes WHERE id = $1::int`, [quizId])
    quizId = await seedExitTicket(f.db, f.course, f.ins.id, verification)
  }

  beforeEach(async () => {
    f = await courseFixture()
    setTestDb(f.db)
    quizId = await seedExitTicket(f.db, f.course, f.ins.id)
    student = await seedStudent(f.db, f.course, "1")
  })
  afterEach(() => {
    setTestDb(null)
    setTestVerifier(null)
  })

  describe("เปิด — the close is open + 10 minutes unless a future close is set", () => {
    it("no close time → closes 10 minutes after now", async () => {
      const before = Date.now()
      const res = await putWindows([{ groupKey: "1", opensAt: "now", closesAt: null }])
      expect(res.status).toBe(200)
      const g = group1(res.body)
      expect(g.state).toBe("open")
      const closes = Date.parse(g.closesAt!)
      expect(closes - Date.parse(g.opensAt)).toBe(10 * MINUTE)
      expect(closes).toBeGreaterThanOrEqual(before + 10 * MINUTE)
      // #200: the log names the open and the close the server set
      const { logs } = await listLogs(f.db, { action: "graded-quiz.window", page: 1, pageSize: 1 })
      expect(logs[0].detail).toBe(`กลุ่ม 1: เปิด ${logInstant(new Date(g.opensAt))} ปิด ${logInstant(new Date(closes))}`)
    })

    it("the close already passed (the card's open now) → closes 10 minutes after now", async () => {
      await setSittingWindow(f.db, quizId, "1", "closed")
      const g = group1((await putWindows([{ groupKey: "1", opensAt: "now", closesAt: null }])).body)
      expect(g.state).toBe("open")
      expect(Date.parse(g.closesAt!) - Date.parse(g.opensAt)).toBe(10 * MINUTE)
    })

    it("only the open sent, the stored close in the past → still 10 minutes", async () => {
      await setSittingWindow(f.db, quizId, "1", "closed")
      const g = group1((await putWindows([{ groupKey: "1", opensAt: "now" }])).body)
      expect(Date.parse(g.closesAt!) - Date.parse(g.opensAt)).toBe(10 * MINUTE)
    })

    it("a future close is kept", async () => {
      const close = new Date(Date.now() + 25 * MINUTE).toISOString()
      const g = group1((await putWindows([{ groupKey: "1", opensAt: "now", closesAt: close }])).body)
      expect(g.closesAt).toBe(close)
    })

    it("a scheduled open with no close closes 10 minutes after that open", async () => {
      const opens = new Date(Date.now() + 60 * MINUTE).toISOString()
      const g = group1((await putWindows([{ groupKey: "1", opensAt: opens, closesAt: null }])).body)
      expect(g.state).toBe("not-open")
      expect(Date.parse(g.closesAt!) - Date.parse(opens)).toBe(10 * MINUTE)
    })

    it("a closed window reopened by clearing its close (open kept) closes 10 minutes after now", async () => {
      await setSittingWindow(f.db, quizId, "1", "closed")
      const before = Date.now()
      const g = group1((await putWindows([{ groupKey: "1", closesAt: null }])).body)
      expect(g.state).toBe("open")
      expect(Date.parse(g.closesAt!)).toBeGreaterThanOrEqual(before + 10 * MINUTE)
      expect(Date.parse(g.closesAt!)).toBeLessThanOrEqual(Date.now() + 10 * MINUTE)
    })

    it("closing now stays closed", async () => {
      await setSittingWindow(f.db, quizId, "1", "open")
      const g = group1((await putWindows([{ groupKey: "1", closesAt: "now" }])).body)
      expect(g.state).toBe("closed")
      const { logs } = await listLogs(f.db, { action: "graded-quiz.window", page: 1, pageSize: 1 })
      expect(logs[0].detail).toBe(`กลุ่ม 1: ปิด ${logInstant(new Date(g.closesAt!))}`)
    })

    it("a Quiz opened with no close keeps no close", async () => {
      quizId = await seedGradedQuiz(f.db, f.course, f.ins.id)
      const g = group1((await putWindows([{ groupKey: "1", opensAt: "now", closesAt: null }])).body)
      expect(g.closesAt).toBeNull()
    })
  })

  it("a Version that failed verify can't open — 409 with its Version number, for every kind", async () => {
    await reseedExit(FAILED)
    const res = await putWindows([{ groupKey: "1", opensAt: "now", closesAt: null }])
    expect(res.status).toBe(409)
    expect(res.body).toMatchObject({ verifyStatus: "failed", versionNo: 1 })
  })

  it("a Version pending verify can't open either", async () => {
    await reseedExit({ ...PASSED, status: "pending", message: "Verifier ไม่ตอบ", toolchain: null })
    expect(await putWindows([{ groupKey: "1", opensAt: "now", closesAt: null }])).toMatchObject({
      status: 409,
      body: { verifyStatus: "pending", versionNo: 1 },
    })
  })

  it("X7: a changed toolchain opens with a warning, not 409", async () => {
    await reseedExit(PASSED)
    const verifier: QuizVerifier = {
      identity: async () => NEW_COMPILER,
      verify: async () => {
        throw new Error("not called")
      },
    }
    setTestVerifier(verifier)
    const res = await putWindows([{ groupKey: "1", opensAt: "now", closesAt: null }])
    expect(res.status).toBe(200)
    expect(res.body.warning).toContain("verify")
    expect(group1(res.body).state).toBe("open")
  })

  it("has no Make-up Sitting — 409", async () => {
    const res = await call(
      MAKEUP as Handler,
      "PUT",
      f.ins.email,
      { opensAt: "now", closesAt: new Date(Date.now() + 60 * MINUTE).toISOString(), reason: "ขาด" },
      { userId: String(student.id) }
    )
    expect(res.status).toBe(409)
  })

  describe("in the Sitting", () => {
    beforeEach(() => setSittingWindow(f.db, quizId, "1", "open"))

    it("refuses paste / window-switch events (403) — the taker sends none", async () => {
      expect((await start(ACCESS_CODE)).status).toBe(201)
      const event = (body: unknown) => call(EVENT as Handler, "POST", student.email, body)
      expect((await event({ kind: "visibility" })).status).toBe(403)
      expect((await event({ kind: "paste_blocked", questionId: "E2" })).status).toBe(403)
    })

    it("still locks at the fifth wrong code", async () => {
      for (let i = 0; i < 4; i++) await start("0000")
      expect(await start("0000")).toMatchObject({ status: 403, body: { reason: "locked" } })
      expect((await start(ACCESS_CODE)).body.reason).toBe("locked")
    })

    it("each Student gets the file's time per person (7 minutes), capped by the close", async () => {
      const res = await start(ACCESS_CODE)
      const deadline = Date.parse(res.body.attempt.deadlineAt)
      expect(deadline - Date.now()).toBeLessThanOrEqual(7 * MINUTE)
      expect(deadline - Date.now()).toBeGreaterThan(6 * MINUTE)
    })
  })

  describe("+10 นาที on an open window (#204)", () => {
    const extend = (groupKey = "1") => call(PUT_WINDOWS as Handler, "PUT", f.ins.email, { extend: { groupKey } })
    /** Group 1's window closing `min` minutes from now, open since 5 minutes ago. */
    const openClosingIn = (min: number) =>
      saveSittingWindows(f.db, quizId, [
        { groupKey: "1", opensAt: new Date(Date.now() - 5 * MINUTE), closesAt: new Date(Date.now() + min * MINUTE), accessCode: ACCESS_CODE },
      ])
    /** The Student's attempt as stored: when it started and its deadline. */
    const stored = async () => {
      const { rows } = await f.db.query<{ started_at: Date; deadline_at: Date }>(
        `SELECT started_at, deadline_at FROM graded_attempts WHERE user_id = $1::int`,
        [student.id]
      )
      return { startedAt: new Date(rows[0].started_at).getTime(), deadline: new Date(rows[0].deadline_at).getTime() }
    }

    it("moves the close ten minutes later and keeps the Access Code", async () => {
      await openClosingIn(3)
      const [was] = await listSittingWindows(f.db, quizId)
      const res = await extend()
      expect(res.status).toBe(200)
      const g = group1(res.body) as ReturnType<typeof group1> & { accessCode: string }
      expect(Date.parse(g.closesAt!)).toBe(was.closesAt!.getTime() + 10 * MINUTE)
      expect(g.accessCode).toBe(ACCESS_CODE)
      expect(g.state).toBe("open")
    })

    it("a Student still sitting gets the extra time, up to their time per person", async () => {
      await openClosingIn(3)
      expect((await start(ACCESS_CODE)).status).toBe(201)
      const before = await stored()
      expect(before.deadline).toBeLessThan(before.startedAt + 4 * MINUTE) // capped by the close

      await extend()
      // min(start + 7 minutes, the new close 13 minutes away) = start + 7
      expect((await stored()).deadline).toBe(before.startedAt + 7 * MINUTE)
    })

    it("the extra time stops at the new close when the time per person is longer", async () => {
      await f.db.query(`UPDATE graded_quizzes SET time_limit_override_min = 60 WHERE id = $1::int`, [quizId])
      await openClosingIn(3)
      expect((await start(ACCESS_CODE)).status).toBe(201)
      await extend()
      const [w] = await listSittingWindows(f.db, quizId)
      expect((await stored()).deadline).toBe(w.closesAt!.getTime())
    })

    it("an attempt not held by the close keeps its deadline — one whose time ran out stays over", async () => {
      await openClosingIn(3)
      // started 8 minutes ago, its own deadline (start + 7) a minute past; not sealed yet
      await seedAttempt(f.db, f.course, quizId, student.id, { startedMinAgo: 8, deadlineInMs: -MINUTE })
      await f.db.query(`UPDATE graded_quizzes SET time_limit_override_min = 60 WHERE id = $1::int`, [quizId])
      const before = await stored()
      await extend()
      expect((await stored()).deadline).toBe(before.deadline)
    })

    it("is logged with the new close", async () => {
      await openClosingIn(3)
      const g = group1((await extend()).body)
      const { logs } = await listLogs(f.db, { action: "graded-quiz.window", page: 1, pageSize: 1 })
      expect(logs[0].detail).toBe(`กลุ่ม 1: ขยายเวลา +10 นาที ปิด ${logInstant(new Date(g.closesAt!))}`)
    })

    it("refused on a window that is not open — not yet open, closed, or never set", async () => {
      await setSittingWindow(f.db, quizId, "1", "not-open")
      expect((await extend()).status).toBe(409)
      await setSittingWindow(f.db, quizId, "1", "closed")
      expect((await extend()).status).toBe(409)
      expect((await extend("")).status).toBe(409)
    })

    it("refused on a Quiz — its close moves only through the editor", async () => {
      quizId = await seedGradedQuiz(f.db, f.course, f.ins.id)
      await setSittingWindow(f.db, quizId, "1", "open")
      const [was] = await listSittingWindows(f.db, quizId)
      expect((await extend()).status).toBe(409)
      const [now] = await listSittingWindows(f.db, quizId)
      expect(now.closesAt).toEqual(was.closesAt)
    })

    it("a TA (not a manager) can't — 403", async () => {
      await openClosingIn(3)
      const res = await call(PUT_WINDOWS as Handler, "PUT", f.ta.email, { extend: { groupKey: "1" } })
      expect(res.status).toBe(403)
    })
  })

  describe("the course home card (#197)", () => {
    const cards = async (email: string) => homeCards((await call(LIST as Handler, "GET", email)).body.gradedQuizzes)

    it("shows while the window is open for the Student's Group, ส่งแล้ว after submitting, gone once closed", async () => {
      expect(await cards(student.email)).toEqual([])
      await setSittingWindow(f.db, quizId, "1", "open")
      expect(await cards(student.email)).toEqual([expect.objectContaining({ id: quizId, status: "open" })])
      await start(ACCESS_CODE)
      expect((await cards(student.email))[0].status).toBe("in-progress")
      await call(SUBMIT as Handler, "POST", student.email)
      expect((await cards(student.email))[0].status).toBe("submitted")
      await setSittingWindow(f.db, quizId, "1", "closed")
      expect(await cards(student.email)).toEqual([])
    })

    it("another Group's open window shows nothing", async () => {
      await setSittingWindow(f.db, quizId, "2", "open")
      expect(await cards(student.email)).toEqual([])
    })

    it("another course's open Exit Ticket never shows", async () => {
      const other = await createCourse(f.db, { code: "C02", year: 2567, semester: 1, nameTh: "ข", nameEn: "B" })
      await createEnrollment(f.db, {
        userId: student.id,
        courseCode: other.code,
        courseYear: other.year,
        courseSemester: other.semester,
        studyGroup: "1",
      })
      const otherId = await seedExitTicket(f.db, other, f.ins.id)
      await setSittingWindow(f.db, otherId, "1", "open")
      expect(await cards(student.email)).toEqual([])
    })
  })

  it("X8: starting after the window closed is refused", async () => {
    await setSittingWindow(f.db, quizId, "1", "closed")
    expect((await start(ACCESS_CODE)).status).toBe(403)
  })
})
