// The Exit Ticket report routes (#198): the same report / export URLs as a Quiz,
// answering the Exit Ticket report (no names in it) and a CSV. Staff only (TA
// reads), course-scoped.
import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { NextRequest, type NextResponse } from "next/server"
import { GET as REPORT } from "./[gid]/report/route"
import { GET as EXPORT } from "./[gid]/report/export/route"
import { courseFixture, setTestDb, sessionFor } from "@/lib/test-support/db"
import type { CourseFixture } from "@/lib/test-support/db"
import { seedStudent } from "@/lib/test-support/quiz"
import { seedAttempt, seedExitTicket } from "@/lib/test-support/graded-quiz"
import { saveAttemptAnswers } from "@/lib/graded-quizzes/attempt-repository"
import { createCourse } from "@/lib/courses/repository"
import { getGradedQuizForCourse } from "@/lib/graded-quizzes/repository"

type Handler = (req: NextRequest, ctx: { params: Promise<never> }) => Promise<NextResponse>
type Student = { id: number; email: string; name: string }

describe("the Exit Ticket report routes (#198)", () => {
  let f: CourseFixture
  let quizId: number
  let s1: Student
  let s2: Student

  function request(handler: Handler, email: string, gid = String(quizId)) {
    const r = new NextRequest("http://localhost/api/x")
    r.cookies.set("session", sessionFor(email))
    return handler(r, {
      params: Promise.resolve({
        code: f.course.code,
        year: String(f.course.year),
        semester: String(f.course.semester),
        gid,
      }) as Promise<never>,
    })
  }
  const report = async (email: string, gid?: string) => {
    const res = await request(REPORT as Handler, email, gid)
    return { status: res.status, body: await res.json() }
  }

  /** A submitted attempt with `answers` (its deadline passed — the read grades it). */
  async function submitted(s: Student, answers: Record<string, unknown>) {
    const a = await seedAttempt(f.db, f.course, quizId, s.id, { startedMinAgo: 10, deadlineInMs: 600_000 })
    await saveAttemptAnswers(f.db, a.id, answers as never)
    await f.db.query(`UPDATE graded_attempts SET deadline_at = $2 WHERE id = $1`, [a.id, new Date(Date.now() - 60_000)])
  }

  beforeEach(async () => {
    f = await courseFixture()
    setTestDb(f.db)
    quizId = await seedExitTicket(f.db, f.course, f.ins.id)
    s1 = await seedStudent(f.db, f.course, "1")
    s2 = await seedStudent(f.db, f.course, "1")
    await seedStudent(f.db, f.course, "2") // never starts
    const quiz = await getGradedQuizForCourse(f.db, f.course, quizId)
    const e1 = quiz!.content.sections[0].questions[0]
    if (e1.type !== "mcq") throw new Error("E1")
    const ub = e1.choices.find((c) => c.correct)!.id
    await submitted(s1, { E1: ub, E2: "เพราะเป็น UB" })
    await submitted(s2, { E1: ub, E2: "ค่าขยะ" })
  })
  afterEach(() => setTestDb(null))

  it("staff (a TA too) read the Exit Ticket report — no names anywhere in it", async () => {
    const res = await report(f.ta.email)
    expect(res.status).toBe(200)
    expect(res.body.overview).toEqual({ enrolled: 3, submitted: 2 })
    const e1 = res.body.questions.find((q: { id: string }) => q.id === "E1")
    expect(e1.choices.find((c: { correct: boolean }) => c.correct)).toMatchObject({ count: 2, percent: 100 })
    const e2 = res.body.questions.find((q: { id: string }) => q.id === "E2")
    expect(e2.answers).toEqual(["ค่าขยะ", "เพราะเป็น UB"])
    expect(e2.sample).toHaveLength(2)
    const json = JSON.stringify(res.body)
    for (const s of [s1, s2]) {
      expect(json).not.toContain(s.email)
      expect(json).not.toContain(s.name)
    }
    expect(json).not.toContain('"students"')
  })

  it("a Student gets 403", async () => {
    expect((await report(s1.email)).status).toBe(403)
    expect((await request(EXPORT as Handler, s1.email)).status).toBe(403)
  })

  it("another course's Exit Ticket is not found", async () => {
    const other = await createCourse(f.db, { code: "C02", year: 2567, semester: 1, nameTh: "ข", nameEn: "B" })
    const otherId = await seedExitTicket(f.db, other, f.ins.id)
    expect((await report(f.ins.email, String(otherId))).status).toBe(404)
  })

  it("exports a CSV: id, title, name, Group, status, each answer, E1's result", async () => {
    const res = await request(EXPORT as Handler, f.ta.email)
    expect(res.status).toBe(200)
    expect(res.headers.get("content-type")).toBe("text/csv; charset=utf-8")
    expect(res.headers.get("content-disposition")).toContain(".csv")
    const lines = (await res.text()).replace(/^﻿/, "").trim().split("\r\n")
    expect(lines[0]).toBe("รหัส,คำนำหน้า,ชื่อ,กลุ่ม,สถานะ,E1 คำตอบ,E2 คำตอบ,E1 ผล")
    expect(lines).toHaveLength(4)
    expect(lines.find((l) => l.includes(s1.name))).toContain(",ส่งแล้ว,ไม่กำหนด อ่านก่อนกำหนดค่าเป็น undefined behavior,เพราะเป็น UB,1")
    expect(lines.filter((l) => l.includes(",ไม่ได้ทำ,"))).toHaveLength(1)
  })
})
