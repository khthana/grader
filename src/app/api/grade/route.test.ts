import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { NextRequest } from "next/server"
import { POST } from "./route"
import { createUser, assignRole } from "@/lib/users/repository"
import { createCourse, assignInstructor } from "@/lib/courses/repository"
import { seedWeeks, listWeeks, setWeekReleased } from "@/lib/weeks/repository"
import { createProblem, setTestCases } from "@/lib/problems/repository"
import { createEnrollment } from "@/lib/enrollments/repository"
import { listSubmissions, getSubmission } from "@/lib/submissions/repository"
import { getProblemById } from "@/lib/problems/repository"
import { freshDb, setTestDb, sessionFor, type Queryable } from "@/lib/test-support/db"

// Mock Piston — external HTTP; tested separately
vi.mock("@/lib/piston", () => ({
  runTestCases: vi.fn(),
  runUnitTestBlock: vi.fn(),
}))

import { runTestCases, runUnitTestBlock } from "@/lib/piston"
const mockRun = vi.mocked(runTestCases)
const mockUnitRun = vi.mocked(runUnitTestBlock)

function gradeReq(body: unknown, token?: string): NextRequest {
  const r = new NextRequest("http://localhost/api/grade", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
  if (token) r.cookies.set("session", token)
  return r
}

const PAST = new Date(Date.now() - 2 * 86400_000).toISOString()
const RECENT = new Date(Date.now() - 86400_000).toISOString()
const FUTURE = new Date(Date.now() + 86400_000).toISOString()

describe("POST /api/grade", () => {
  let db: Queryable
  let problemId: number
  let studentId: number

  beforeEach(async () => {
    db = freshDb()
    setTestDb(db)
    mockRun.mockReset()
    mockUnitRun.mockReset()

    const ins = await createUser(db, { email: "ins@kmitl.ac.th", name: "Ins" })
    await assignRole(db, ins.id, "Instructor")
    const student = await createUser(db, { email: "student@kmitl.ac.th", name: "Student", idCode: "64010001" })
    await assignRole(db, student.id, "Student")
    studentId = student.id

    const course = await createCourse(db, { code: "C01", year: 2567, semester: 1, nameTh: "ก", nameEn: "A" })
    await assignInstructor(db, course, ins.id)
    await createEnrollment(db, {
      courseCode: course.code,
      courseYear: course.year,
      courseSemester: course.semester,
      userId: student.id,
    })

    await seedWeeks(db, course)
    const weeks = await listWeeks(db, course)
    await setWeekReleased(db, weeks[0].id, true)
    const problem = await createProblem(db, {
      courseCode: course.code,
      courseYear: course.year,
      courseSemester: course.semester,
      weekId: weeks[0].id,
      title: "Hello",
      score: 30,
    })
    problemId = problem.id
    await setTestCases(db, problemId, [
      { input: "", expectedOutput: "Hello", isHidden: false, score: 20, sortOrder: 0 },
      { input: "", expectedOutput: "World", isHidden: true,  score: 10, sortOrder: 1 },
    ])
  })

  afterEach(() => setTestDb(null))

  it("returns 401 when not signed in", async () => {
    const res = await POST(gradeReq({ problemId, code: "print('x')", mode: "run" }))
    expect(res.status).toBe(401)
  })

  it("returns 400 for missing code", async () => {
    const token = sessionFor("student@kmitl.ac.th")
    const res = await POST(gradeReq({ problemId }, token))
    expect(res.status).toBe(400)
  })

  it("returns 404 for unknown problemId", async () => {
    const token = sessionFor("student@kmitl.ac.th")
    const res = await POST(gradeReq({ problemId: 99999, code: "print('x')", mode: "run" }, token))
    expect(res.status).toBe(404)
  })

  it("an inaccessible problem looks exactly like an unknown one — no id probing (#80)", async () => {
    const out = await createUser(db, { email: "out@kmitl.ac.th", name: "Out" })
    await assignRole(db, out.id, "Instructor")
    const token = sessionFor("out@kmitl.ac.th")
    const probe = async (id: number) => {
      const res = await POST(gradeReq({ problemId: id, code: "print('x')", mode: "run" }, token))
      return { status: res.status, body: await res.json() }
    }
    expect(await probe(problemId)).toEqual(await probe(99999))
    expect(mockRun).not.toHaveBeenCalled()
  })

  it("mode:run — runs every case; a Student sees a hidden case's pass/fail only", async () => {
    const [visible, hidden] = (await getProblemById(db, problemId))!.testCases
    mockRun.mockResolvedValue([
      { testCaseId: visible.id, passed: true, actualOutput: "Hello", expectedOutput: "Hello", executionTime: 0 },
      { testCaseId: hidden.id, passed: false, actualOutput: "Hello", expectedOutput: "World", executionTime: 0 },
    ])
    const token = sessionFor("student@kmitl.ac.th")
    const res = await POST(gradeReq({ problemId, code: "print('Hello')", mode: "run" }, token))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.pointsEarned).toBe(20)
    expect(body.pointsMax).toBe(30)
    expect(mockRun.mock.calls[0][1].map((c: { isHidden: boolean }) => c.isHidden)).toEqual([false, true])
    expect(body.results[0]).toMatchObject({ passed: true, actualOutput: "Hello", expectedOutput: "Hello" })
    expect(body.results[1]).toMatchObject({ passed: false, hidden: true })
    expect(JSON.stringify(body.results[1])).not.toContain("World")
  })

  it("mode:run — fail every case → pointsEarned = 0 of all cases", async () => {
    mockRun.mockResolvedValue([
      { testCaseId: 1, passed: false, actualOutput: "x", expectedOutput: "Hello", executionTime: 0 },
    ])
    const token = sessionFor("student@kmitl.ac.th")
    const res = await POST(gradeReq({ problemId, code: "print('x')", mode: "run" }, token))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.pointsEarned).toBe(0)
    expect(body.pointsMax).toBe(30)
  })

  it("mode:submit — pass all → pointsEarned = sum of all tc scores, stored", async () => {
    mockRun.mockResolvedValue([
      { testCaseId: 1, passed: true, actualOutput: "Hello", expectedOutput: "Hello", executionTime: 0 },
      { testCaseId: 2, passed: true, actualOutput: "World", expectedOutput: "World", executionTime: 0 },
    ])
    const token = sessionFor("student@kmitl.ac.th")
    const res = await POST(gradeReq({ problemId, code: "print('Hello')", mode: "submit" }, token))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.pointsEarned).toBe(30)
    expect(body.pointsMax).toBe(30)
    const subs = await listSubmissions(db, problemId)
    expect(subs[0].pointsEarned).toBe(30)
  })

  it("mode:submit — partial pass → partial pointsEarned, stored", async () => {
    mockRun.mockResolvedValue([
      { testCaseId: 1, passed: true,  actualOutput: "Hello", expectedOutput: "Hello", executionTime: 0 },
      { testCaseId: 2, passed: false, actualOutput: "x",     expectedOutput: "World", executionTime: 0 },
    ])
    const token = sessionFor("student@kmitl.ac.th")
    const res = await POST(gradeReq({ problemId, code: "print('Hello')", mode: "submit" }, token))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.pointsEarned).toBe(20)
    expect(body.pointsMax).toBe(30)
    const subs = await listSubmissions(db, problemId)
    expect(subs[0].pointsEarned).toBe(20)
  })

  // ── Deadline enforcement ─────────────────────────────────────────────────

  it("mode:submit past close_at → 403, no submission stored", async () => {
    const course = await createCourse(db, { code: "C02", year: 2567, semester: 1, nameTh: "ข", nameEn: "B" })
    await createEnrollment(db, { courseCode: course.code, courseYear: course.year, courseSemester: course.semester, userId: studentId })
    await seedWeeks(db, course)
    const weeks = await listWeeks(db, course)
    await setWeekReleased(db, weeks[0].id, true)
    const p = await createProblem(db, {
      courseCode: course.code, courseYear: course.year, courseSemester: course.semester,
      weekId: weeks[0].id, title: "Closed",
      dueAt: PAST, closeAt: RECENT,
    })
    const token = sessionFor("student@kmitl.ac.th")
    const res = await POST(gradeReq({ problemId: p.id, code: "print('x')", mode: "submit" }, token))
    expect(res.status).toBe(403)
    const subs = await listSubmissions(db, p.id)
    expect(subs).toHaveLength(0)
  })

  it("mode:submit past due_at but before close_at → 200, is_late = true", async () => {
    const course = await createCourse(db, { code: "C03", year: 2567, semester: 1, nameTh: "ค", nameEn: "C" })
    const student = await createUser(db, { email: "student2@kmitl.ac.th", name: "S2", idCode: "64010002" })
    await assignRole(db, student.id, "Student")
    await createEnrollment(db, { courseCode: course.code, courseYear: course.year, courseSemester: course.semester, userId: student.id })
    await seedWeeks(db, course)
    const weeks = await listWeeks(db, course)
    await setWeekReleased(db, weeks[0].id, true)
    const p = await createProblem(db, {
      courseCode: course.code, courseYear: course.year, courseSemester: course.semester,
      weekId: weeks[0].id, title: "Late",
      dueAt: RECENT, closeAt: FUTURE,
    })
    await setTestCases(db, p.id, [
      { input: "", expectedOutput: "x", isHidden: false, sortOrder: 0 },
    ])
    mockRun.mockResolvedValue([
      { testCaseId: 1, passed: true, actualOutput: "x", expectedOutput: "x", executionTime: 0 },
    ])
    const token = sessionFor("student2@kmitl.ac.th")
    const res = await POST(gradeReq({ problemId: p.id, code: "print('x')", mode: "submit" }, token))
    expect(res.status).toBe(200)
    const subs = await listSubmissions(db, p.id)
    expect(subs).toHaveLength(1)
    expect(subs[0].isLate).toBe(true)
  })

  it("mode:submit before due_at → 200, is_late = false, submission stored", async () => {
    mockRun.mockResolvedValue([
      { testCaseId: 1, passed: true, actualOutput: "Hello", expectedOutput: "Hello", executionTime: 0 },
      { testCaseId: 2, passed: true, actualOutput: "World", expectedOutput: "World", executionTime: 0 },
    ])
    const token = sessionFor("student@kmitl.ac.th")
    const res = await POST(gradeReq({ problemId, code: "print('Hello')", mode: "submit" }, token))
    expect(res.status).toBe(200)
    const subs = await listSubmissions(db, problemId)
    expect(subs).toHaveLength(1)
    expect(subs[0].isLate).toBe(false)
    expect(subs[0].userId).toBe(studentId)
  })

  it("mode:submit student not enrolled → 404 (not linked to the course, #80)", async () => {
    const other = await createUser(db, { email: "other@kmitl.ac.th", name: "Other", idCode: "99" })
    await assignRole(db, other.id, "Student")
    const token = sessionFor("other@kmitl.ac.th")
    const res = await POST(gradeReq({ problemId, code: "print('x')", mode: "submit" }, token))
    expect(res.status).toBe(404)
  })

  it("mode:submit linked to the course but neither enrolled nor staff → 403", async () => {
    // A course_instructors row with only the Student role links the user to
    // the course without making them staff — so the enrollment check decides.
    const other = await createUser(db, { email: "linked@kmitl.ac.th", name: "Linked" })
    await assignRole(db, other.id, "Student")
    await assignInstructor(db, { code: "C01", year: 2567, semester: 1 }, other.id)
    const res = await POST(gradeReq({ problemId, code: "print('x')", mode: "submit" }, sessionFor("linked@kmitl.ac.th")))
    expect(res.status).toBe(403)
    expect(mockRun).not.toHaveBeenCalled()
  })

  it("no deadlines (both NULL) → 200, is_late = false", async () => {
    mockRun.mockResolvedValue([
      { testCaseId: 1, passed: true, actualOutput: "Hello", expectedOutput: "Hello", executionTime: 0 },
      { testCaseId: 2, passed: true, actualOutput: "World", expectedOutput: "World", executionTime: 0 },
    ])
    const token = sessionFor("student@kmitl.ac.th")
    const res = await POST(gradeReq({ problemId, code: "print('Hello')", mode: "submit" }, token))
    expect(res.status).toBe(200)
    const subs = await listSubmissions(db, problemId)
    expect(subs[0].isLate).toBe(false)
  })

  it("mode:run → 200, no submission stored", async () => {
    mockRun.mockResolvedValue([
      { testCaseId: 1, passed: true, actualOutput: "Hello", expectedOutput: "Hello", executionTime: 0 },
    ])
    const token = sessionFor("student@kmitl.ac.th")
    const res = await POST(gradeReq({ problemId, code: "print('Hello')", mode: "run" }, token))
    expect(res.status).toBe(200)
    const subs = await listSubmissions(db, problemId)
    expect(subs).toHaveLength(0)
  })

  // ── Code policy ─────────────────────────────────────────────────────────

  it("blacklist violation → 200, pointsEarned=0, Piston not called", async () => {
    const p = await createProblem(db, {
      courseCode: "C01", courseYear: 2567, courseSemester: 1,
      weekId: (await listWeeks(db, { code: "C01", year: 2567, semester: 1 }))[0].id,
      title: "Policy Q", blacklist: ["sorted"],
    })
    await setTestCases(db, p.id, [{ input: "", expectedOutput: "x", isHidden: false, sortOrder: 0 }])
    const token = sessionFor("student@kmitl.ac.th")
    const res = await POST(gradeReq({ problemId: p.id, code: "x = sorted(lst)", mode: "run" }, token))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.pointsEarned).toBe(0)
    expect(mockRun).not.toHaveBeenCalled()
  })

  it("whitelist violation → 200, pointsEarned=0, Piston not called", async () => {
    const p = await createProblem(db, {
      courseCode: "C01", courseYear: 2567, courseSemester: 1,
      weekId: (await listWeeks(db, { code: "C01", year: 2567, semester: 1 }))[0].id,
      title: "Whitelist Q", whitelist: ["def"],
    })
    await setTestCases(db, p.id, [{ input: "", expectedOutput: "x", isHidden: false, sortOrder: 0 }])
    const token = sessionFor("student@kmitl.ac.th")
    const res = await POST(gradeReq({ problemId: p.id, code: "x = 1 + 1", mode: "run" }, token))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.pointsEarned).toBe(0)
    expect(mockRun).not.toHaveBeenCalled()
  })

  it("mode:submit + blacklist violation → 200, pointsEarned=0, NO submission stored", async () => {
    const p = await createProblem(db, {
      courseCode: "C01", courseYear: 2567, courseSemester: 1,
      weekId: (await listWeeks(db, { code: "C01", year: 2567, semester: 1 }))[0].id,
      title: "Policy submit Q", blacklist: ["sorted"],
    })
    await setTestCases(db, p.id, [{ input: "", expectedOutput: "x", isHidden: false, sortOrder: 0 }])
    const token = sessionFor("student@kmitl.ac.th")
    const res = await POST(gradeReq({ problemId: p.id, code: "x = sorted(lst)", mode: "submit" }, token))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.pointsEarned).toBe(0)
    expect(mockRun).not.toHaveBeenCalled()
    // A policy violation is not a graded attempt — no Submission row.
    const subs = await listSubmissions(db, p.id)
    expect(subs).toHaveLength(0)
  })

  it("no policy (empty lists) → tests run normally", async () => {
    mockRun.mockResolvedValue([
      { testCaseId: 1, passed: true, actualOutput: "Hello", expectedOutput: "Hello", executionTime: 0 },
    ])
    const token = sessionFor("student@kmitl.ac.th")
    const res = await POST(gradeReq({ problemId, code: "print('Hello')", mode: "run" }, token))
    expect(res.status).toBe(200)
    expect(mockRun).toHaveBeenCalledOnce()
  })

  // ── Unit Test Mode ───────────────────────────────────────────────────────

  it("unit problem: every Test Item passes → pointsEarned = problem.score", async () => {
    const weeks = await listWeeks(db, { code: "C01", year: 2567, semester: 1 })
    const p = await createProblem(db, {
      courseCode: "C01", courseYear: 2567, courseSemester: 1,
      weekId: weeks[0].id, title: "Add fn", score: 25,
      problemType: "unit", unitTestCode: "assert add(1, 2) == 3",
    })
    mockUnitRun.mockResolvedValue({ items: 2, passing: 2, failure: null, log: "" })
    const token = sessionFor("student@kmitl.ac.th")
    const res = await POST(gradeReq({ problemId: p.id, code: "def add(a, b): return a + b", mode: "run" }, token))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.pointsEarned).toBe(25)
    expect(body.pointsMax).toBe(25)
    expect(mockUnitRun).toHaveBeenCalledOnce()
    expect(mockUnitRun).toHaveBeenCalledWith("def add(a, b): return a + b", "assert add(1, 2) == 3")
    expect(mockRun).not.toHaveBeenCalled()
  })

  describe("unit problem failure: students get the Unit Check report, never the log (#79, #169)", () => {
    const TESTS = "assert add(1, 2) == 3  # SECRET_TEST"
    // Student code runs in the same file as the tests, so it can echo the file
    // back through the exception message and stdout.
    const DUMP = "raise AssertionError(open(__file__).read())"
    let pid: number

    beforeEach(async () => {
      const weeks = await listWeeks(db, { code: "C01", year: 2567, semester: 1 })
      const p = await createProblem(db, {
        courseCode: "C01", courseYear: 2567, courseSemester: 1,
        weekId: weeks[0].id, title: "Add fn wrong", score: 25,
        problemType: "unit", unitTestCode: TESTS,
      })
      pid = p.id
      mockUnitRun.mockImplementation(async (code, tests) => ({
        items: 4,
        passing: 1,
        failure: { item: 2, kind: "assertion", message: "กรณีเลขลบ" },
        log: `--- stdout ---
${code}
--- traceback ---
${tests}`,
      }))
    })

    it("student gets the Passing Run score + the failing Test Item, never the log", async () => {
      const res = await POST(gradeReq({ problemId: pid, code: DUMP, mode: "submit" }, sessionFor("student@kmitl.ac.th")))
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body).toMatchObject({ pointsEarned: 6.25, totalTests: 4, passedTests: 1 })
      expect(body.results.map((r: { testCaseId: number; passed: boolean }) => [r.testCaseId, r.passed])).toEqual([
        [1, true],
        [2, false],
      ])
      expect(body.results[1].unitFailure).toEqual({ item: 2, kind: "assertion", message: "กรณีเลขลบ" })
      expect(JSON.stringify(body)).not.toContain("SECRET_TEST")
    })

    it("the stored submission keeps the traceback for staff review", async () => {
      await POST(gradeReq({ problemId: pid, code: DUMP, mode: "submit" }, sessionFor("student@kmitl.ac.th")))
      const subs = await listSubmissions(db, pid)
      const full = await getSubmission(db, subs[0].id)
      expect(JSON.stringify(full?.results)).toContain("SECRET_TEST")
    })

    it.each(["run", "submit"] as const)("course staff still see the traceback (mode:%s)", async (mode) => {
      const res = await POST(gradeReq({ problemId: pid, code: DUMP, mode }, sessionFor("ins@kmitl.ac.th")))
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.results[1].error).toContain("SECRET_TEST")
    })
  })

  it("stores the submission's language from the problem, ignoring the request body", async () => {
    const weeks = await listWeeks(db, { code: "C01", year: 2567, semester: 1 })
    const p = await createProblem(db, {
      courseCode: "C01", courseYear: 2567, courseSemester: 1,
      weekId: weeks[0].id, title: "C problem", score: 10, language: "c",
    })
    await setTestCases(db, p.id, [{ input: "3 4", expectedOutput: "7", isHidden: false, score: 10, sortOrder: 0 }])
    mockRun.mockResolvedValue([
      { testCaseId: 1, passed: true, actualOutput: "7", expectedOutput: "7", executionTime: 0 },
    ])
    const token = sessionFor("student@kmitl.ac.th")
    // Client claims python; the server must record the problem's language (c).
    const res = await POST(gradeReq({ problemId: p.id, code: "int main(){}", language: "python", mode: "submit" }, token))
    expect(res.status).toBe(200)
    const subs = await listSubmissions(db, p.id)
    expect(subs[0].language).toBe("c")
  })

  it("io problem still uses runTestCases — no regression", async () => {
    mockRun.mockResolvedValue([
      { testCaseId: 1, passed: true, actualOutput: "Hello", expectedOutput: "Hello", executionTime: 0 },
    ])
    const token = sessionFor("student@kmitl.ac.th")
    await POST(gradeReq({ problemId, code: "print('Hello')", mode: "run" }, token))
    expect(mockRun).toHaveBeenCalledOnce()
    expect(mockUnitRun).not.toHaveBeenCalled()
  })

  // ── Per-test-case scoring ────────────────────────────────────────────────

  it("per-test-case scoring: pass 1 of 2 → pointsEarned = score of passing case", async () => {
    const course = await createCourse(db, { code: "C10", year: 2567, semester: 1, nameTh: "ก", nameEn: "A" })
    await seedWeeks(db, course)
    const weeks = await listWeeks(db, course)
    await setWeekReleased(db, weeks[0].id, true)
    const student = await createUser(db, { email: "s10@kmitl.ac.th", name: "S10", idCode: "10" })
    await assignRole(db, student.id, "Student")
    await createEnrollment(db, { courseCode: course.code, courseYear: course.year, courseSemester: course.semester, userId: student.id })
    const p = await createProblem(db, {
      courseCode: course.code, courseYear: course.year, courseSemester: course.semester,
      weekId: weeks[0].id, title: "Scoring Q", score: 30,
    })
    await setTestCases(db, p.id, [
      { input: "", expectedOutput: "A", isHidden: false, score: 20, sortOrder: 0 },
      { input: "", expectedOutput: "B", isHidden: false, score: 10, sortOrder: 1 },
    ])
    const detail = await getProblemById(db, p.id)
    const [tc1, tc2] = detail!.testCases
    mockRun.mockResolvedValue([
      { testCaseId: tc1.id, passed: true,  actualOutput: "A", expectedOutput: "A", executionTime: 0 },
      { testCaseId: tc2.id, passed: false, actualOutput: "x", expectedOutput: "B", executionTime: 0 },
    ])
    const token = sessionFor("s10@kmitl.ac.th")
    const res = await POST(gradeReq({ problemId: p.id, code: "print('A')", mode: "submit" }, token))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.pointsEarned).toBe(20)
    expect(body.pointsMax).toBe(30)
  })
})

describe("POST /api/grade — hidden test cases are redacted for students (#71)", () => {
  let db: Queryable
  let problemId: number
  let hiddenId: number
  let visibleId: number

  beforeEach(async () => {
    db = freshDb()
    setTestDb(db)
    mockRun.mockReset()
    const ins = await createUser(db, { email: "ins@kmitl.ac.th", name: "Ins" })
    await assignRole(db, ins.id, "Instructor")
    const student = await createUser(db, { email: "student@kmitl.ac.th", name: "S" })
    await assignRole(db, student.id, "Student")
    const course = await createCourse(db, { code: "C01", year: 2567, semester: 1, nameTh: "ก", nameEn: "A" })
    await assignInstructor(db, course, ins.id)
    await createEnrollment(db, {
      courseCode: course.code,
      courseYear: course.year,
      courseSemester: course.semester,
      userId: student.id,
    })
    await seedWeeks(db, course)
    const weeks = await listWeeks(db, course)
    await setWeekReleased(db, weeks[0].id, true)
    problemId = (
      await createProblem(db, {
        courseCode: course.code,
        courseYear: course.year,
        courseSemester: course.semester,
        weekId: weeks[0].id,
        title: "Echo",
      })
    ).id
    const cases = await setTestCases(db, problemId, [
      { input: "a", expectedOutput: "A", isHidden: false, score: 10, sortOrder: 0 },
      { input: "secret-in", expectedOutput: "SECRET-OUT", isHidden: true, score: 10, sortOrder: 1 },
    ])
    visibleId = cases[0].id
    hiddenId = cases[1].id
    mockRun.mockResolvedValue([
      { testCaseId: visibleId, passed: false, actualOutput: "x", expectedOutput: "A", executionTime: 0 },
      {
        testCaseId: hiddenId,
        passed: false,
        actualOutput: "echo: secret-in",
        expectedOutput: "SECRET-OUT",
        executionTime: 0,
        error: "stderr: secret-in",
      },
    ])
  })

  afterEach(() => setTestDb(null))

  it("student submit: hidden case keeps pass/fail but loses expected/actual/error", async () => {
    const res = await POST(
      gradeReq({ problemId, code: "print(input())", mode: "submit" }, sessionFor("student@kmitl.ac.th"))
    )
    expect(res.status).toBe(200)
    const body = await res.json()
    const text = JSON.stringify(body)
    expect(text).not.toContain("SECRET-OUT")
    expect(text).not.toContain("secret-in")

    const hidden = body.results.find((r: { testCaseId: number }) => r.testCaseId === hiddenId)
    expect(hidden).toMatchObject({ passed: false, hidden: true, expectedOutput: "", actualOutput: "" })
    expect(hidden.error).toBeUndefined()

    const visible = body.results.find((r: { testCaseId: number }) => r.testCaseId === visibleId)
    expect(visible).toMatchObject({ expectedOutput: "A", actualOutput: "x" })
    expect(visible.hidden).toBeUndefined()
  })

  it("the stored submission keeps full results for staff review", async () => {
    await POST(
      gradeReq({ problemId, code: "print(input())", mode: "submit" }, sessionFor("student@kmitl.ac.th"))
    )
    const [sub] = await listSubmissions(db, problemId)
    expect(JSON.stringify(sub.results)).toContain("SECRET-OUT")
  })

  it("instructor gets unredacted results", async () => {
    const res = await POST(
      gradeReq({ problemId, code: "print(input())", mode: "submit" }, sessionFor("ins@kmitl.ac.th"))
    )
    expect(JSON.stringify(await res.json())).toContain("SECRET-OUT")
  })
})

// #225 — a Split Test Set: each Student runs and is graded with their own
// Group's cases only; a Group with none can neither run nor submit.
describe("POST /api/grade — Split Test Set", () => {
  let db: Queryable
  let problemId: number

  async function student(email: string, studyGroup: string | null, course: { code: string; year: number; semester: number }) {
    const u = await createUser(db, { email, name: email, idCode: email.slice(0, 8) })
    await assignRole(db, u.id, "Student")
    await createEnrollment(db, {
      courseCode: course.code,
      courseYear: course.year,
      courseSemester: course.semester,
      userId: u.id,
      studyGroup,
    })
  }

  beforeEach(async () => {
    db = freshDb()
    setTestDb(db)
    mockRun.mockReset()
    mockRun.mockImplementation(async (_code, cases) =>
      cases.map((tc) => ({
        testCaseId: tc.id,
        passed: true,
        actualOutput: tc.expectedOutput,
        expectedOutput: tc.expectedOutput,
        executionTime: 1,
      }))
    )

    const ins = await createUser(db, { email: "ins@kmitl.ac.th", name: "Ins" })
    await assignRole(db, ins.id, "Instructor")
    const course = await createCourse(db, { code: "C01", year: 2567, semester: 1, nameTh: "ก", nameEn: "A" })
    await assignInstructor(db, course, ins.id)
    await student("s17@kmitl.ac.th", "17", course)
    await student("s18@kmitl.ac.th", "18", course)
    await student("s19@kmitl.ac.th", "19", course)

    await seedWeeks(db, course)
    const weeks = await listWeeks(db, course)
    await setWeekReleased(db, weeks[0].id, true)
    const problem = await createProblem(db, {
      courseCode: course.code,
      courseYear: course.year,
      courseSemester: course.semester,
      weekId: weeks[0].id,
      title: "Split",
      score: 2,
    })
    problemId = problem.id
    await setTestCases(db, problemId, [
      { input: "", expectedOutput: "A17", isHidden: false, score: 1, sortOrder: 0, groupKey: "17" },
      { input: "", expectedOutput: "B17", isHidden: true, score: 1, sortOrder: 1, groupKey: "17" },
      { input: "", expectedOutput: "A18", isHidden: false, score: 2, sortOrder: 2, groupKey: "18" },
    ])
  })

  afterEach(() => setTestDb(null))

  const ran = () => mockRun.mock.calls[0][1].map((tc) => tc.expectedOutput)

  it("runs a Student's own Group's cases only", async () => {
    const res = await POST(gradeReq({ problemId, code: "x", mode: "run" }, sessionFor("s18@kmitl.ac.th")))
    expect(res.status).toBe(200)
    expect(ran()).toEqual(["A18"])
    const body = await res.json()
    expect(body).toMatchObject({ pointsEarned: 2, pointsMax: 2, totalTests: 1 })
    expect(JSON.stringify(body)).not.toContain("17")
  })

  it("grades and stores a submit against the Student's Group", async () => {
    const res = await POST(gradeReq({ problemId, code: "x", mode: "submit" }, sessionFor("s17@kmitl.ac.th")))
    expect(res.status).toBe(200)
    expect(ran()).toEqual(["A17", "B17"])
    const [sub] = await listSubmissions(db, problemId)
    expect(sub).toMatchObject({ pointsEarned: 2, pointsMax: 2 })
  })

  it("refuses a Student whose Group has no cases — no fallback", async () => {
    for (const mode of ["run", "submit"]) {
      const res = await POST(gradeReq({ problemId, code: "x", mode }, sessionFor("s19@kmitl.ac.th")))
      expect(res.status).toBe(403)
      expect((await res.json()).error).toBe("โจทย์นี้ยังไม่มีชุดทดสอบสำหรับกลุ่มของคุณ")
    }
    expect(mockRun).not.toHaveBeenCalled()
    expect(await listSubmissions(db, problemId)).toHaveLength(0)
  })

  it("a Student can't pick another Group's cases", async () => {
    await POST(gradeReq({ problemId, code: "x", mode: "run", group: "17" }, sessionFor("s18@kmitl.ac.th")))
    expect(ran()).toEqual(["A18"])
  })

  it("staff run the Group they ask for, else the first", async () => {
    await POST(gradeReq({ problemId, code: "x", mode: "run", group: "18" }, sessionFor("ins@kmitl.ac.th")))
    expect(ran()).toEqual(["A18"])
    mockRun.mockClear()
    await POST(gradeReq({ problemId, code: "x", mode: "run" }, sessionFor("ins@kmitl.ac.th")))
    expect(ran()).toEqual(["A17", "B17"])
  })
})
