import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { NextRequest, type NextResponse } from "next/server"
import { GET as LIST, POST as CREATE } from "./problems/route"
import { GET as GET_PROBLEM, PUT as PUT_PROBLEM, DELETE as DELETE_PROBLEM } from "./problems/[pid]/route"
import { POST as RUN_REFERENCE } from "./problems/run-reference/route"
import { POST as GENERATE } from "./problems/generate/route"
import { GET as SUBMISSIONS } from "./problems/[pid]/submissions/route"
import { GET as GET_SUBMISSION, PUT as REVIEW } from "./problems/[pid]/submissions/[sid]/route"
import { GET as GRADEBOOK } from "./gradebook/route"
import { GET as ASSIGNMENTS } from "./assignments/route"
import { GET as WEEKS } from "./weeks/route"
import { POST as IMPORT_QUIZ } from "./quizzes/route"
import { POST as GRADE } from "@/app/api/grade/route"
import { courseFixture, setTestDb, setDisabledFeatures, sessionFor } from "@/lib/test-support/db"
import type { CourseFixture } from "@/lib/test-support/db"
import { seedStudent } from "@/lib/test-support/quiz"
import { assignRole, createUser, findUserByEmail } from "@/lib/users/repository"
import { listWeeks, setWeekReleased } from "@/lib/weeks/repository"
import { createProblem, setTestCases } from "@/lib/problems/repository"
import { createSubmission } from "@/lib/submissions/repository"
import { setTestRunner, type CodeRunner } from "@/lib/grading"

type Handler = (req: NextRequest, ctx: { params: Promise<never> }) => Promise<NextResponse>
// name, handler, HTTP method, route params beyond the course
type RouteCase = [string, Handler, "GET" | "PUT" | "POST" | "DELETE", Record<string, string>]

// Programming Assignments switched off → Problems and everything built on them
// absent for everyone (#126): every problems / gradebook / assignments route and
// /api/grade 404 — the runner is never called — while Weeks stay (Quizzes use
// them); switching back on finds Problems, Test Cases and Submissions intact.
describe("programming API with Programming Assignments off (#126)", () => {
  let f: CourseFixture
  let student: { email: string }
  let problemId: number
  let submissionId: number
  let weekId: number
  let runner: CodeRunner
  const adminEmail = "admin@kmitl.ac.th"

  function req(method: string, email: string, body?: unknown) {
    const r = new NextRequest("http://localhost/api/x", {
      method,
      headers: { "content-type": "application/json" },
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
  async function setProgramming(on: boolean) {
    await setDisabledFeatures(f.db, f.course, on ? [] : ["programming"])
  }

  beforeEach(async () => {
    f = await courseFixture()
    setTestDb(f.db)
    runner = {
      runTestCases: vi.fn(async () => [{ testCaseId: 0, passed: true, actualOutput: "2", expectedOutput: "2" }]),
      runUnitTestBlock: vi.fn(),
    } as unknown as CodeRunner
    setTestRunner(runner)
    student = await seedStudent(f.db, f.course, "1")
    const studentId = (await findUserByEmail(f.db, student.email))!.id
    const admin = await createUser(f.db, { email: adminEmail, name: "Admin" })
    await assignRole(f.db, admin.id, "Admin")
    weekId = (await listWeeks(f.db, f.course))[0].id
    await setWeekReleased(f.db, weekId, true)
    const problem = await createProblem(f.db, {
      courseCode: f.course.code,
      courseYear: f.course.year,
      courseSemester: f.course.semester,
      weekId,
      title: "บวกเลข",
    })
    problemId = problem.id
    await setTestCases(f.db, problemId, [{ input: "1 1", expectedOutput: "2", isHidden: false, sortOrder: 0 }])
    const submission = await createSubmission(f.db, {
      problemId,
      userId: studentId,
      courseCode: f.course.code,
      courseYear: f.course.year,
      courseSemester: f.course.semester,
      code: "print(2)",
      language: "python",
      pointsEarned: 10,
      pointsMax: 10,
      isLate: false,
      results: [],
    })
    submissionId = submission.id
  })
  afterEach(() => {
    setTestDb(null)
    setTestRunner(null)
  })

  const routes = (): RouteCase[] => {
    const p = { pid: String(problemId) }
    return [
      ["GET problems", LIST, "GET", {}],
      ["POST problems", CREATE, "POST", {}],
      ["GET problem", GET_PROBLEM, "GET", p],
      ["PUT problem", PUT_PROBLEM, "PUT", p],
      ["DELETE problem", DELETE_PROBLEM, "DELETE", p],
      ["POST run-reference", RUN_REFERENCE, "POST", {}],
      ["POST generate", GENERATE, "POST", {}],
      ["GET submissions", SUBMISSIONS, "GET", p],
      ["GET submission", GET_SUBMISSION, "GET", { ...p, sid: String(submissionId) }],
      ["PUT submission", REVIEW, "PUT", { ...p, sid: String(submissionId) }],
      ["GET gradebook", GRADEBOOK, "GET", {}],
      ["GET assignments", ASSIGNMENTS, "GET", {}],
    ]
  }

  it("every problems, gradebook and assignments route answers 404 to a Student, an Instructor and an Admin", async () => {
    await setProgramming(false)
    for (const email of [student.email, f.ins.email, adminEmail]) {
      // Every body is {} — the gate answers before any route parses it.
      for (const [name, handler, method, extra] of routes()) {
        const res = await handler(req(method, email, method === "GET" ? undefined : {}), ctx(extra))
        expect(res.status, `${name} as ${email}`).toBe(404)
      }
    }
  })

  it("/api/grade answers 404 to run and submit — the code runner is never called", async () => {
    await setProgramming(false)
    for (const email of [student.email, f.ins.email, adminEmail]) {
      for (const mode of ["run", "submit"]) {
        const res = await GRADE(req("POST", email, { problemId, code: "print(2)", mode }))
        expect(res.status, `${mode} as ${email}`).toBe(404)
      }
    }
    expect(runner.runTestCases).not.toHaveBeenCalled()
  })

  it("Weeks stay — they can still be read, and a Quiz can still be bound to one", async () => {
    await setProgramming(false)
    const weeks = await WEEKS(req("GET", f.ins.email), ctx())
    expect(weeks.status).toBe(200)
    const small = {
      title: "Pre-test",
      questions: [
        {
          no: 1,
          topic: "Loop",
          prompt: "1+1?",
          choices: [
            { letter: "A", text: "2", correct: true },
            { letter: "B", text: "3", correct: false },
          ],
          feedback: "เพราะ A",
        },
      ],
    }
    const res = await IMPORT_QUIZ(req("POST", f.ins.email, { data: small, weekId }), ctx())
    expect(res.status).toBe(201)
    expect((await res.json()).quiz.weekId).toBe(weekId)
  })

  it("switching back on finds the Problem, its Test Cases and Submissions as they were, and grading works", async () => {
    await setProgramming(false)
    await setProgramming(true)

    const problem = await GET_PROBLEM(req("GET", f.ins.email), ctx({ pid: String(problemId) }))
    expect(problem.status).toBe(200)
    expect((await problem.json()).problem.testCases).toHaveLength(1)
    const subs = await SUBMISSIONS(req("GET", f.ins.email), ctx({ pid: String(problemId) }))
    expect((await subs.json()).submissions).toHaveLength(1)
    const res = await GRADE(req("POST", student.email, { problemId, code: "print(2)", mode: "run" }))
    expect(res.status).toBe(200)
    expect(runner.runTestCases).toHaveBeenCalled()
  })
})
