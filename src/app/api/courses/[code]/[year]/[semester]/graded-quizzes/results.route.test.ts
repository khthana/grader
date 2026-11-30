import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { NextRequest, type NextResponse } from "next/server"
import { GET as GET_ATTEMPT, POST as START } from "./[gid]/attempt/route"
import { PUT as SAVE } from "./[gid]/attempt/answers/[qid]/route"
import { POST as SUBMIT } from "./[gid]/attempt/submit/route"
import { GET as RESULTS } from "./[gid]/results/route"
import { GET as STUDENT_RESULT } from "./[gid]/results/[userId]/route"
import { GET as GET_RELEASE, PUT as PUT_RELEASE } from "./[gid]/release/route"
import { courseFixture, setTestDb, sessionFor } from "@/lib/test-support/db"
import type { CourseFixture } from "@/lib/test-support/db"
import { seedStudent } from "@/lib/test-support/quiz"
import { ACCESS_CODE, MINUTE, seedAttempt, seedGradedQuiz, setSittingWindow } from "@/lib/test-support/graded-quiz"
import { saveAttemptAnswers } from "@/lib/graded-quizzes/attempt-repository"
import { ANSWER_KEY_FIELDS } from "@/lib/graded-quizzes/student-view"
import { listLogs } from "@/lib/logs"

type Handler = (req: NextRequest, ctx: { params: Promise<never> }) => Promise<NextResponse>
type Student = { id: number; email: string }
type Row = { userId: number; status: string; earned: number | null; pending: number; submitReason: string | null }

const A1_RIGHT = ["+a", "+b", "+c", "-c", "-b", "+d", "-d", "caught e", "end", "-a"].join("\n")

function allKeys(v: unknown, keys = new Set<string>()): Set<string> {
  if (Array.isArray(v)) v.forEach((x) => allKeys(x, keys))
  else if (v && typeof v === "object") {
    for (const [k, x] of Object.entries(v)) {
      keys.add(k)
      allKeys(x, keys)
    }
  }
  return keys
}

describe("Graded Quiz automatic scoring and Result Release (#140)", () => {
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
  const results = (email = f.ins.email) => call(RESULTS as Handler, "GET", email)
  const rowOf = async (s: Student): Promise<Row> =>
    (await results()).body.rows.find((r: Row) => r.userId === s.id)
  const release = (released: boolean, email = f.ins.email) => call(PUT_RELEASE as Handler, "PUT", email, { released })

  /** s1 starts, answers A1 (2), B1a wrong (0), B1b half (0.5) and C3 (pending), then submits. */
  async function sitAndSubmit(s: Student, submitBody: unknown = {}) {
    await call(START as Handler, "POST", s.email, { code: ACCESS_CODE })
    // The start drew A1's Variant at random; A1_RIGHT is v1's output.
    await f.db.query(`UPDATE graded_attempts SET variant_map = $1::jsonb WHERE user_id = $2::int`, [
      JSON.stringify({ A1: "v1" }),
      s.id,
    ])
    const save = (qid: string, answer: unknown) => call(SAVE as Handler, "PUT", s.email, { answer }, { qid })
    await save("A1", A1_RIGHT)
    await save("B1a", "A")
    await save("B1b", { w: "-Wreorder", fix: "?" })
    await save("C3", "เพราะ ASan")
    return call(SUBMIT as Handler, "POST", s.email, submitBody)
  }

  beforeEach(async () => {
    f = await courseFixture()
    setTestDb(f.db)
    quizId = await seedGradedQuiz(f.db, f.course, f.ins.id)
    s1 = await seedStudent(f.db, f.course, "1")
    s2 = await seedStudent(f.db, f.course, "1")
    await setSittingWindow(f.db, quizId, "1", "open")
  })
  afterEach(() => setTestDb(null))

  it("grades on the server when the Student submits — staff see the score before release, the Student only 'ส่งแล้ว'", async () => {
    const submitted = await sitAndSubmit(s1, { score: 999, points: 999 })
    expect(submitted.status).toBe(200)
    expect(submitted.body.result).toBeNull()
    expect(await rowOf(s1)).toMatchObject({ status: "submitted", earned: 2.5, pending: 1, submitReason: "user" })
    expect(await rowOf(s2)).toMatchObject({ status: "not-started", earned: null })

    const before = (await sit(s1)).body
    expect(before).toMatchObject({ status: "submitted", result: null, quiz: { released: false } })
    const keys = allKeys(before)
    for (const field of [...ANSWER_KEY_FIELDS, "earned", "diff"]) expect(keys.has(field), field).toBe(false)
  })

  it("grades a timed-out attempt once, on the first read after the deadline — staff's read too", async () => {
    const attempt = await seedAttempt(f.db, f.course, quizId, s2.id, { startedMinAgo: 30, deadlineInMs: -MINUTE })
    await saveAttemptAnswers(f.db, attempt.id, { B1a: "B", B2: "A" })
    expect(await rowOf(s2)).toMatchObject({ status: "submitted", submitReason: "timeout", earned: 2, pending: 0 })
    expect(await rowOf(s2)).toMatchObject({ earned: 2 })
    const { rows } = await f.db.query(`SELECT question_id FROM graded_attempt_scores WHERE attempt_id = $1::int`, [
      attempt.id,
    ])
    expect(rows).toHaveLength(5)
  })

  it("releases for everyone at once — then the Student sees score, answers, key, diff and feedback", async () => {
    await sitAndSubmit(s1)
    const res = await release(true)
    expect(res.status).toBe(200)
    expect(res.body.releasedAt).not.toBeNull()

    const after = (await sit(s1)).body
    expect(after.quiz.released).toBe(true)
    expect(after.result).toMatchObject({ earned: 2.5, max: 6, pending: 1 })
    const questions = after.result.sections.flatMap((s: { questions: unknown[] }) => s.questions)
    const byId = new Map(questions.map((q: { id: string }) => [q.id, q]))
    expect(byId.get("B1a")).toMatchObject({ answer: "A", earned: 0, key: { correctChoiceId: "B" } })
    expect(byId.get("A1")).toMatchObject({ earned: 2, key: { type: "trace" } })
    expect(byId.get("B1b")).toMatchObject({ earned: 0.5, key: { type: "fill" } })

    const { logs } = await listLogs(f.db, { page: 1, pageSize: 50 })
    expect(logs.find((l) => l.action === "graded-quiz.release")).toMatchObject({
      targetId: quizId,
      detail: "ประกาศผล (คำเตือน: กลุ่ม 1 ยังเปิดสอบอยู่, ยังมีคำตอบข้อตอบสั้นที่ยังไม่ตรวจ 1 คำตอบ)",
    })
    await release(true)
    const again = await listLogs(f.db, { page: 1, pageSize: 50 })
    expect(again.logs.filter((l) => l.action === "graded-quiz.release")).toHaveLength(1)
  })

  it("can be taken back — the result is hidden again", async () => {
    await sitAndSubmit(s1)
    await release(true)
    expect((await release(false)).body.releasedAt).toBeNull()
    expect((await sit(s1)).body.result).toBeNull()
    const { logs } = await listLogs(f.db, { page: 1, pageSize: 50 })
    expect(logs.find((l) => l.detail === "ยกเลิกประกาศผล")).toBeDefined()
  })

  it("warns, never blocks: a window still open and short answers not scored", async () => {
    await sitAndSubmit(s1)
    const state = await call(GET_RELEASE as Handler, "GET", f.ta.email)
    expect(state.body).toEqual({
      releasedAt: null,
      warnings: ["กลุ่ม 1 ยังเปิดสอบอยู่", "ยังมีคำตอบข้อตอบสั้นที่ยังไม่ตรวจ 1 คำตอบ"],
    })
    const res = await release(true)
    expect(res.status).toBe(200)
    expect(res.body.warnings).toHaveLength(2)
  })

  it("staff read one Student's full result before release; nobody else may", async () => {
    await sitAndSubmit(s1)
    const one = await call(STUDENT_RESULT as Handler, "GET", f.ta.email, undefined, { userId: String(s1.id) })
    expect(one.status).toBe(200)
    expect(one.body.result).toMatchObject({ earned: 2.5, pending: 1 })
    expect((await call(STUDENT_RESULT as Handler, "GET", f.ins.email, undefined, { userId: String(s2.id) })).status).toBe(
      404
    )
    expect((await call(STUDENT_RESULT as Handler, "GET", s2.email, undefined, { userId: String(s1.id) })).status).toBe(403)
  })

  it("only a manager releases; Students read no scores table", async () => {
    expect((await release(true, f.ta.email)).status).toBe(403)
    expect((await results(s1.email)).status).toBe(403)
  })
})
