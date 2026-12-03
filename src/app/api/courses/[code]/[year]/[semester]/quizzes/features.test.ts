import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { NextRequest, type NextResponse } from "next/server"
import { GET as LIST, POST as IMPORT } from "./route"
import { POST as PREVIEW } from "./preview/route"
import { GET as GET_QUIZ, PUT as PUT_QUIZ, DELETE as DELETE_QUIZ } from "./[qid]/route"
import { GET as GET_WINDOWS, PUT as PUT_WINDOWS } from "./[qid]/windows/route"
import { GET as GET_ATTEMPT, PUT as PUT_ATTEMPT } from "./[qid]/[round]/attempt/route"
import { POST as SUBMIT } from "./[qid]/[round]/attempt/submit/route"
import { GET as REPORT } from "./[qid]/report/route"
import { GET as EXPORT } from "./[qid]/report/export/route"
import { GET as STUDENT_ANSWERS } from "./[qid]/attempts/[userId]/route"
import { courseFixture, setTestDb, setDisabledFeatures, sessionFor } from "@/lib/test-support/db"
import type { CourseFixture } from "@/lib/test-support/db"
import { seedQuiz, seedStudent, setWindow } from "@/lib/test-support/quiz"
import { assignRole, createUser, findUserByEmail } from "@/lib/users/repository"
import type { QuizDetail } from "@/lib/quizzes/repository"

type Handler = (req: NextRequest, ctx: { params: Promise<never> }) => Promise<NextResponse>

// Quizzes switched off → absent for everyone (#124): every quizzes route 404s,
// before any role check; switching back on finds everything as it was.
describe("quizzes API with the Quizzes Course Feature off (#124)", () => {
  let f: CourseFixture
  let quiz: QuizDetail
  let student: { email: string }
  let studentId: number
  const adminEmail = "admin@kmitl.ac.th"

  function req(method: string, email: string, body?: unknown) {
    const r = new NextRequest("http://localhost/api/x", {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    r.cookies.set("session", sessionFor(email))
    return r
  }
  const ctx = (extra: Record<string, string> = {}) => ({
    params: Promise.resolve({
      code: f.course.code,
      year: String(f.course.year),
      semester: String(f.course.semester),
      ...extra,
    }) as Promise<never>,
  })
  async function setQuizzes(on: boolean) {
    await setDisabledFeatures(f.db, f.course, on ? [] : ["quizzes"])
  }

  beforeEach(async () => {
    f = await courseFixture()
    setTestDb(f.db)
    quiz = await seedQuiz(f.db, f.course)
    student = await seedStudent(f.db, f.course, "1")
    studentId = (await findUserByEmail(f.db, student.email))!.id
    const admin = await createUser(f.db, { email: adminEmail, name: "Admin" })
    await assignRole(f.db, admin.id, "Admin")
    await setWindow(f.db, quiz.id, "pre", "1", "open")
  })
  afterEach(() => setTestDb(null))

  const routes = (): [string, Handler, string, Record<string, string>][] => {
    const q = { qid: String(quiz.id) }
    const round = { ...q, round: "pre" }
    return [
      ["GET quizzes", LIST, "GET", {}],
      ["POST quizzes (import)", IMPORT, "POST", {}],
      ["POST preview", PREVIEW, "POST", {}],
      ["GET quiz", GET_QUIZ, "GET", q],
      ["PUT quiz", PUT_QUIZ, "PUT", q],
      ["DELETE quiz", DELETE_QUIZ, "DELETE", q],
      ["GET windows", GET_WINDOWS, "GET", q],
      ["PUT windows", PUT_WINDOWS, "PUT", q],
      ["GET attempt", GET_ATTEMPT, "GET", round],
      ["PUT attempt", PUT_ATTEMPT, "PUT", round],
      ["POST submit", SUBMIT, "POST", round],
      ["GET report", REPORT, "GET", q],
      ["GET report export", EXPORT, "GET", q],
      ["GET one student's answers", STUDENT_ANSWERS, "GET", { ...q, userId: String(studentId) }],
    ]
  }

  it("names the report download for its on-screen name, Pre/Post-test (#189)", async () => {
    const res = await EXPORT(req("GET", f.ins.email), ctx({ qid: String(quiz.id) }))
    expect(res.status).toBe(200)
    expect(res.headers.get("Content-Disposition")).toBe(`attachment; filename="pre-post-test-${quiz.id}-report.xlsx"`)
  })

  it("every quizzes route answers 404 to a Student, an Instructor and an Admin", async () => {
    await setQuizzes(false)
    for (const email of [student.email, f.ins.email, adminEmail]) {
      for (const [name, handler, method, extra] of routes()) {
        const res = await handler(req(method, email, method === "GET" ? undefined : {}), ctx(extra))
        expect(res.status, `${name} as ${email}`).toBe(404)
      }
    }
  })

  it("switching back on finds the Quiz and an in-progress attempt's answers as they were", async () => {
    const qid = String(quiz.questions[0].id)
    const round = { qid: String(quiz.id), round: "pre" }
    expect((await PUT_ATTEMPT(req("PUT", student.email, { answers: { [qid]: "A" } }), ctx(round))).status).toBe(200)

    await setQuizzes(false)
    expect((await GET_ATTEMPT(req("GET", student.email), ctx(round))).status).toBe(404)

    await setQuizzes(true)
    const quizRes = await GET_QUIZ(req("GET", f.ins.email), ctx({ qid: String(quiz.id) }))
    expect(quizRes.status).toBe(200)
    const res = await GET_ATTEMPT(req("GET", student.email), ctx(round))
    expect(res.status).toBe(200)
    expect((await res.json()).attempt.answers).toEqual({ [qid]: "A" })
  })
})
