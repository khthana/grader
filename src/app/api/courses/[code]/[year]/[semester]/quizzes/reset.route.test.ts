// Reset (ล้างการทดสอบ) a Pre/Post-test Quiz (#206): both rounds' windows
// unscheduled, every Quiz Attempt deleted, the questions kept.
import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { NextRequest, type NextResponse } from "next/server"
import { GET as SUMMARY, POST as RESET } from "./[qid]/reset/route"
import { GET as QUIZ } from "./[qid]/route"
import { GET as OPEN } from "./[qid]/[round]/attempt/route"
import { courseFixture, setTestDb, sessionFor, type CourseFixture } from "@/lib/test-support/db"
import { seedQuiz, seedStudent, setWindow } from "@/lib/test-support/quiz"
import { listLogs } from "@/lib/logs"
import type { Queryable } from "@/lib/db"
import type { QuizDetail } from "@/lib/quizzes/repository"

type Handler = (req: NextRequest, ctx: { params: Promise<never> }) => Promise<NextResponse>
type Student = { id: number; email: string; name: string }

describe("Reset a Pre/Post-test Quiz (#206)", () => {
  let f: CourseFixture
  let quiz: QuizDetail
  let s1: Student
  let s2: Student

  async function call(handler: Handler, method: string, email: string, body?: unknown, round = "pre") {
    const r = new NextRequest("http://localhost/api/x", { method, body: body === undefined ? undefined : JSON.stringify(body) })
    r.cookies.set("session", sessionFor(email))
    const res = await handler(r, {
      params: Promise.resolve({
        code: f.course.code,
        year: String(f.course.year),
        semester: String(f.course.semester),
        qid: String(quiz.id),
        round,
      }) as Promise<never>,
    })
    return { status: res.status, body: await res.json() }
  }
  const reset = (body: unknown = {}, email = f.ins.email) => call(RESET as Handler, "POST", email, body)
  const summary = (email = f.ins.email) => call(SUMMARY as Handler, "GET", email)
  /** A Student opens an open round, which starts their attempt. */
  const start = async (s: Student, round: "pre" | "post") =>
    expect((await call(OPEN as Handler, "GET", s.email, undefined, round)).body.state).toBe("open")
  const count = async (table: string) =>
    Number((await f.db.query(`SELECT COUNT(*)::int AS n FROM ${table} WHERE quiz_id = $1::int`, [quiz.id])).rows[0].n)

  beforeEach(async () => {
    f = await courseFixture()
    setTestDb(f.db)
    quiz = await seedQuiz(f.db, f.course)
    s1 = await seedStudent(f.db, f.course, "1")
    s2 = await seedStudent(f.db, f.course, "1")
    await setWindow(f.db, quiz.id, "pre", "1", "open")
    await setWindow(f.db, quiz.id, "post", "1", "open")
  })
  afterEach(() => setTestDb(null))

  it("with nobody's attempt: a plain reset — both rounds' windows unscheduled, the questions kept", async () => {
    expect(await summary()).toMatchObject({ status: 200, body: { title: "Pre W1", released: false, students: [] } })
    expect((await reset()).status).toBe(200)
    expect(await count("quiz_windows")).toBe(0)
    expect(await count("quiz_questions")).toBe(3)
  })

  describe("once Students have attempts", () => {
    beforeEach(async () => {
      await start(s1, "pre")
      await start(s1, "post")
      await start(s2, "pre")
    })

    it("the summary names each Student once", async () => {
      expect((await summary()).body.students).toEqual([s1.name, s2.name].sort())
    })

    it("no title, or a wrong one → 409 with the names, nothing deleted", async () => {
      for (const body of [{}, { confirmTitle: "Pre" }]) {
        const res = await reset(body)
        expect(res.status).toBe(409)
        expect(res.body.students).toHaveLength(2)
      }
      expect(await count("quiz_attempts")).toBe(3)
      expect(await count("quiz_windows")).toBe(2)
    })

    it("the title typed → every attempt in both rounds deleted; the Quiz is no longer locked", async () => {
      expect((await call(QUIZ as Handler, "GET", f.ins.email)).body.quiz.locked).toBe(true)
      expect((await reset({ confirmTitle: "Pre W1" })).status).toBe(200)
      expect(await count("quiz_attempts")).toBe(0)
      expect(await count("quiz_windows")).toBe(0)
      expect(await count("quiz_questions")).toBe(3)
      expect((await call(QUIZ as Handler, "GET", f.ins.email)).body.quiz.locked).toBe(false)
    })

    it("is logged naming the Students whose work was deleted", async () => {
      await reset({ confirmTitle: "Pre W1" })
      const { logs } = await listLogs(f.db, { action: "quiz.reset", page: 1, pageSize: 1 })
      expect(logs[0].detail).toContain(s1.name)
      expect(logs[0].detail).toContain(s2.name)
      expect(logs[0].targetId).toBe(quiz.id)
    })

    it("afterwards a Student can start again once it is reopened", async () => {
      await reset({ confirmTitle: "Pre W1" })
      await setWindow(f.db, quiz.id, "pre", "1", "open")
      await start(s1, "pre")
      expect(await count("quiz_attempts")).toBe(1)
    })
  })

  it("someone starts after a summary that listed nobody → the plain confirm gets 409 with their name", async () => {
    expect((await summary()).body.students).toEqual([])
    await start(s1, "pre")
    const res = await reset({})
    expect(res.status).toBe(409)
    expect(res.body.students).toEqual([s1.name])
    expect(await count("quiz_attempts")).toBe(1)
  })

  it("deletes inside one transaction — every write on its connection, a failure part-way rolls back", async () => {
    await start(s1, "pre")
    const real = f.db as Queryable & { connect: () => Promise<{ query: Queryable["query"]; release: () => void }> }
    const log: [via: "pool" | "tx", sql: string][] = []
    setTestDb({
      query: (text: string, params?: unknown[]) => {
        log.push(["pool", text])
        return real.query(text, params)
      },
      connect: async () => {
        const client = await real.connect()
        return {
          query: (text: string, params?: unknown[]) => {
            log.push(["tx", text])
            if (/DELETE FROM quiz_windows/.test(text)) throw new Error("boom")
            return client.query(text, params)
          },
          release: () => client.release(),
        }
      },
    } as unknown as Queryable)

    await expect(reset({ confirmTitle: "Pre W1" })).rejects.toThrow("boom")
    const tx = log.filter(([via]) => via === "tx").map(([, sql]) => sql.trim().split(/\s+/).slice(0, 3).join(" "))
    expect(tx).toContain("DELETE FROM quiz_attempts")
    expect(tx.at(-1)).toBe("ROLLBACK")
    expect(log.filter(([via, sql]) => via === "pool" && /^\s*(INSERT|UPDATE|DELETE)/i.test(sql))).toEqual([])
  })

  it("a TA (not a manager) can neither read nor reset — 403", async () => {
    expect((await summary(f.ta.email)).status).toBe(403)
    expect((await reset({}, f.ta.email)).status).toBe(403)
    expect(await count("quiz_windows")).toBe(2)
  })
})
