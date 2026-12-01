import { describe, it, expect, beforeEach, afterEach } from "vitest"
import * as XLSX from "xlsx"
import { NextRequest, type NextResponse } from "next/server"
import { GET as REPORT } from "./[gid]/report/route"
import { GET as EXPORT } from "./[gid]/report/export/route"
import { PUT as SCORE } from "./[gid]/attempts/[aid]/scores/[qid]/route"
import { courseFixture, setTestDb, sessionFor } from "@/lib/test-support/db"
import type { CourseFixture } from "@/lib/test-support/db"
import { seedStudent } from "@/lib/test-support/quiz"
import { seedAttempt, seedGradedQuiz } from "@/lib/test-support/graded-quiz"
import { saveAttemptAnswers } from "@/lib/graded-quizzes/attempt-repository"
import { recordAttemptEvent } from "@/lib/graded-quizzes/event-repository"
import { updateCourse } from "@/lib/courses/repository"
import { assignRole, createUser } from "@/lib/users/repository"

type Handler = (req: NextRequest, ctx: { params: Promise<never> }) => Promise<NextResponse>
type Student = { id: number; email: string }

describe("Graded Quiz report and .xlsx export (#145)", () => {
  let f: CourseFixture
  let quizId: number
  let s1: Student
  let s2: Student
  let s3: Student

  function request(handler: Handler, email: string, query = "", method = "GET", body?: unknown, extra: Record<string, string> = {}) {
    const r = new NextRequest(`http://localhost/api/x${query}`, { method, body: body === undefined ? undefined : JSON.stringify(body) })
    r.cookies.set("session", sessionFor(email))
    return handler(r, {
      params: Promise.resolve({
        code: f.course.code,
        year: String(f.course.year),
        semester: String(f.course.semester),
        gid: String(quizId),
        ...extra,
      }) as Promise<never>,
    })
  }
  const report = async (email = f.ins.email, query = "") => {
    const res = await request(REPORT as Handler, email, query)
    return { status: res.status, body: await res.json() }
  }
  const question = (body: { questions: { id: string }[] }, id: string) => body.questions.find((q) => q.id === id) as Record<string, unknown>

  /** An attempt whose deadline has passed — the report's read grades it. */
  async function timedOut(s: Student, answers: Record<string, unknown>) {
    const a = await seedAttempt(f.db, f.course, quizId, s.id, { startedMinAgo: 30, deadlineInMs: 600_000 })
    await saveAttemptAnswers(f.db, a.id, answers as never)
    await f.db.query(`UPDATE graded_attempts SET deadline_at = $2 WHERE id = $1`, [a.id, new Date(Date.now() - 60_000)])
    return a.id
  }

  beforeEach(async () => {
    f = await courseFixture()
    setTestDb(f.db)
    await updateCourse(f.db, f.course, { nameTh: f.course.nameTh, nameEn: f.course.nameEn, language: "cpp" })
    quizId = await seedGradedQuiz(f.db, f.course, f.ins.id)
    s1 = await seedStudent(f.db, f.course, "1")
    s2 = await seedStudent(f.db, f.course, "1")
    s3 = await seedStudent(f.db, f.course, "2") // never starts
  })
  afterEach(() => setTestDb(null))

  it("staff — TA included — read it; counted, graded attempts with the effective score; ?group= narrows it", async () => {
    const a1 = await timedOut(s1, { B1a: "B", B2: "C" })
    await timedOut(s2, { B1a: "A", B2: "C" })
    // a voided attempt never counts
    const s4 = await seedStudent(f.db, f.course, "1")
    const v = await timedOut(s4, { B1a: "B" })
    await f.db.query(`UPDATE graded_attempts SET voided_at = now(), void_reason = 'x' WHERE id = $1`, [v])
    await recordAttemptEvent(f.db, { gradedQuizId: quizId, userId: s4.id, attemptId: v, kind: "visibility", at: new Date(), detail: {} })

    const res = await report(f.ta.email)
    expect(res.status).toBe(200)
    expect(res.body.overview).toMatchObject({ enrolled: 4, submitted: 2, graded: 2, average: 0.5 })
    expect(question(res.body, "B1a")).toMatchObject({ scored: 2, fullPercent: 50, average: 0.5 })
    // nor do the events of a voided attempt
    expect(res.body.students.find((r: { userId: number }) => r.userId === s4.id).events.visibility).toBe(0)
    expect(question(res.body, "B2").choices).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: "C", count: 2 }), expect.objectContaining({ id: "A", count: 0 })])
    )

    // an override is the score the report uses
    await request(SCORE as Handler, f.ins.email, "", "PUT", { points: 1, reason: "ยอมรับ" }, { aid: String(a1), qid: "B2" })
    expect(question((await report()).body, "B2")).toMatchObject({ fullPercent: 50, average: 0.5 })

    const g2 = await report(f.ins.email, "?group=2")
    expect(g2.body.group).toBe("2")
    expect(g2.body.overview).toMatchObject({ enrolled: 1, submitted: 0, average: null })
    expect(g2.body.students.map((s: { userId: number }) => s.userId)).toEqual([s3.id])
    expect(g2.body.groups.map((g: { key: string }) => g.key)).toEqual(expect.arrayContaining(["1", "2", ""]))
  })

  it("export: sheets รายคน (with Version, reason and event counts) and รายข้อ", async () => {
    const a1 = await timedOut(s1, { B1a: "B" })
    const at = new Date()
    for (const kind of ["paste_blocked", "paste_blocked", "visibility"] as const) {
      await recordAttemptEvent(f.db, { gradedQuizId: quizId, userId: s1.id, attemptId: a1, kind, at, detail: {} })
    }
    const res = await request(EXPORT as Handler, f.ta.email, "?group=1")
    expect(res.status).toBe(200)
    expect(res.headers.get("Content-Type")).toContain("spreadsheetml")
    const wb = XLSX.read(new Uint8Array(await res.arrayBuffer()), { type: "array" })
    expect(wb.SheetNames).toEqual(["รายคน", "รายข้อ"])
    const people = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets["รายคน"], { header: 1 })
    expect(people[0]).toEqual(expect.arrayContaining(["รหัส", "คำนำหน้า", "ชื่อ", "กลุ่ม", "Version", "รวม", "เต็ม", "เหตุผลการส่ง"]))
    expect(people).toHaveLength(3) // the header + Group 1's two Students
    const row = people.find((r) => r.includes(1) && r.includes("หมดเวลา"))!
    expect(row.slice(-3)).toEqual(["หมดเวลา", 2, 1])
    const questions = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets["รายข้อ"], { header: 1 })
    expect(questions).toHaveLength(6)
  })

  it("Students and outsiders get no report; a switched-off Feature 404s", async () => {
    expect((await report(s1.email)).status).toBe(403)
    expect((await request(EXPORT as Handler, s1.email)).status).toBe(403)
    const outsider = await createUser(f.db, { email: "out@x.ac.th", name: "นอก" })
    await assignRole(f.db, outsider.id, "Instructor")
    expect((await report(outsider.email)).status).toBe(403)
    await updateCourse(f.db, f.course, { nameTh: f.course.nameTh, nameEn: f.course.nameEn, features: { ...f.course.features, "graded-quiz": false } })
    expect((await report()).status).toBe(404)
  })
})
