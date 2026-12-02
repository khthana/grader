import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { NextRequest, type NextResponse } from "next/server"
import { POST as IMPORT } from "./route"
import { POST as PREVIEW } from "./preview/route"
import { GET as GET_ONE } from "./[gid]/route"
import { POST as VERIFY } from "./[gid]/verify/route"
import { PUT as PUT_WINDOWS } from "./[gid]/windows/route"
import { POST as START } from "./[gid]/attempt/route"
import { courseFixture, setTestDb, sessionFor } from "@/lib/test-support/db"
import type { CourseFixture } from "@/lib/test-support/db"
import { updateCourse } from "@/lib/courses/repository"
import { seedStudent } from "@/lib/test-support/quiz"
import { ACCESS_CODE, fakeVerifierFor, setSittingWindow } from "@/lib/test-support/graded-quiz"
import { parseGradedQuizImport, type GradedQuizContent } from "@/lib/graded-quizzes/import"
import { setTestVerifier, VerifierUnavailableError, type QuizVerifier } from "@/lib/graded-quizzes/verifier"
import { listLogs } from "@/lib/logs"
import w03 from "@/lib/graded-quizzes/fixtures/w03-quiz.json"

type Handler = (req: NextRequest, ctx: { params: Promise<never> }) => Promise<NextResponse>

const down: QuizVerifier = {
  async identity() {
    throw new VerifierUnavailableError("ECONNREFUSED")
  },
  async verify() {
    throw new VerifierUnavailableError("ECONNREFUSED")
  },
}

describe("Graded Quiz verification — import, verify ใหม่, no window before it passes (#141)", () => {
  let f: CourseFixture
  let content: GradedQuizContent
  let student: { id: number; email: string }

  async function call(handler: Handler, method: string, email: string, body?: unknown, gid?: number) {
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
        ...(gid === undefined ? {} : { gid: String(gid) }),
      }) as Promise<never>,
    })
    return { status: res.status, body: await res.json() }
  }
  async function importW03(): Promise<number> {
    const res = await call(IMPORT as Handler, "POST", f.ins.email, { data: w03 })
    expect(res.status).toBe(201)
    return res.body.gradedQuiz.id
  }

  beforeEach(async () => {
    f = await courseFixture()
    setTestDb(f.db)
    await updateCourse(f.db, f.course, { nameTh: f.course.nameTh, nameEn: f.course.nameEn, language: "cpp" })
    student = await seedStudent(f.db, f.course, "1")
    const parsed = parseGradedQuizImport(w03, { language: "cpp" })
    if (!parsed.ok) throw new Error("W3 fixture does not parse")
    content = parsed.quiz
  })
  afterEach(() => {
    setTestDb(null)
    setTestVerifier(null)
  })

  it("import stores the report per question and Variant, with the toolchain", async () => {
    setTestVerifier(fakeVerifierFor(content))
    const id = await importW03()
    const { body } = await call(GET_ONE as Handler, "GET", f.ta.email, undefined, id)
    expect(body.gradedQuiz.verifyStatus).toBe("passed")
    const report = body.gradedQuiz.verifyReport
    expect(report.toolchain.compiler).toContain("13.3.0")
    expect(report.programs.map((p: { questionId: string; variantId: string | null; ok: boolean }) => [p.questionId, p.variantId, p.ok])).toEqual([
      ["A1", "v1", true],
      ["A1", "v2", true],
      ["B1a", null, true],
      ["B2", null, true],
    ])
  })

  it("a program that prints the wrong output fails, with its step and diff", async () => {
    setTestVerifier(fakeVerifierFor(content, { ok: false }))
    const id = await importW03()
    const { body } = await call(GET_ONE as Handler, "GET", f.ins.email, undefined, id)
    expect(body.gradedQuiz.verifyStatus).toBe("failed")
    const a1 = body.gradedQuiz.verifyReport.programs[0]
    expect(a1).toMatchObject({ questionId: "A1", ok: false, failedStep: "expected" })
    expect(a1.diff.length).toBeGreaterThan(0)
  })

  it("the Verifier down: the import still saves, pending with why", async () => {
    setTestVerifier(down)
    const id = await importW03()
    const { body } = await call(GET_ONE as Handler, "GET", f.ins.email, undefined, id)
    expect(body.gradedQuiz.verifyStatus).toBe("pending")
    expect(body.gradedQuiz.verifyReport.message).toContain("ติดต่อ Verifier ไม่ได้")
  })

  it("preview shows the report without saving", async () => {
    setTestVerifier(fakeVerifierFor(content, { ok: false }))
    const res = await call(PREVIEW as Handler, "POST", f.ins.email, { data: w03 })
    expect(res.status).toBe(200)
    expect(res.body.verification.status).toBe("failed")
  })

  it("verify ใหม่ verifies the current Version again and logs it; a TA can't", async () => {
    setTestVerifier(down)
    const id = await importW03()
    expect((await call(VERIFY as Handler, "POST", f.ta.email, undefined, id)).status).toBe(403)

    setTestVerifier(fakeVerifierFor(content))
    const res = await call(VERIFY as Handler, "POST", f.ins.email, undefined, id)
    expect(res.status).toBe(200)
    expect(res.body.gradedQuiz).toMatchObject({ verifyStatus: "passed", versionNo: 1 })
    const { logs } = await listLogs(f.db, { page: 1, pageSize: 50 })
    expect(logs.find((l) => l.action === "graded-quiz.update")?.detail).toBe("verify version 1: passed")
  })

  it("a window can't open on a Version that is pending or failed (409) — closing one still works", async () => {
    setTestVerifier(down)
    const id = await importW03()
    const open = await call(PUT_WINDOWS as Handler, "PUT", f.ins.email, { windows: [{ groupKey: "1", opensAt: "now" }] }, id)
    expect(open.status).toBe(409)
    expect(open.body).toMatchObject({ verifyStatus: "pending" })

    // A window opened while it was verified closes even after a re-verify fails.
    setTestVerifier(fakeVerifierFor(content))
    await call(VERIFY as Handler, "POST", f.ins.email, undefined, id)
    await setSittingWindow(f.db, id, "1", "open")
    setTestVerifier(fakeVerifierFor(content, { ok: false }))
    expect((await call(VERIFY as Handler, "POST", f.ins.email, undefined, id)).body.gradedQuiz.verifyStatus).toBe("failed")
    const close = await call(PUT_WINDOWS as Handler, "PUT", f.ins.email, { windows: [{ groupKey: "1", closesAt: "now" }] }, id)
    expect(close.status).toBe(200)
    // …and the time per person can still be set.
    expect((await call(PUT_WINDOWS as Handler, "PUT", f.ins.email, { timeLimitMin: 30 }, id)).status).toBe(200)
  })

  it("a window already open can't be started on once a re-verify fails", async () => {
    setTestVerifier(fakeVerifierFor(content))
    const id = await importW03()
    await setSittingWindow(f.db, id, "1", "open")
    setTestVerifier(fakeVerifierFor(content, { ok: false }))
    await call(VERIFY as Handler, "POST", f.ins.email, undefined, id)
    const res = await call(START as Handler, "POST", student.email, { code: ACCESS_CODE }, id)
    expect(res.status).toBe(403)
    expect(res.body.reason).toBe("not-verified")
  })

  it("opens once verified", async () => {
    setTestVerifier(fakeVerifierFor(content))
    const id = await importW03()
    const open = await call(PUT_WINDOWS as Handler, "PUT", f.ins.email, { windows: [{ groupKey: "1", opensAt: "now" }] }, id)
    expect(open.status).toBe(200)
  })
})
