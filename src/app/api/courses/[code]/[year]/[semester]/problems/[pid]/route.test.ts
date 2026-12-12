import { NO_TEST_ITEM_ERROR } from "@/lib/grading/unit-check"
import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { NextRequest } from "next/server"
import { DELETE, GET, PUT } from "./route"
import { updateCourse } from "@/lib/courses/repository"
import { createUser, assignRole } from "@/lib/users/repository"
import { createEnrollment } from "@/lib/enrollments/repository"
import { createProblem, getProblemById, setTestCases } from "@/lib/problems/repository"
import { listWeeks, setWeekReleased } from "@/lib/weeks/repository"
import { courseFixture, setTestDb, sessionFor } from "@/lib/test-support/db"
import type { CourseFixture } from "@/lib/test-support/db"

describe("PUT /api/courses/[code]/[year]/[semester]/problems/[pid] — unit mode guard", () => {
  let f: CourseFixture
  let problemId: number
  let weekId: number

  function req(body: unknown, session?: string): NextRequest {
    const r = new NextRequest(
      `http://localhost/api/courses/${f.course.code}/${f.course.year}/${f.course.semester}/problems/${problemId}`,
      { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }
    )
    r.cookies.set("session", session ?? sessionFor(f.ins.email))
    return r
  }

  function ctx() {
    return {
      params: Promise.resolve({
        code: f.course.code,
        year: String(f.course.year),
        semester: String(f.course.semester),
        pid: String(problemId),
      }),
    }
  }

  beforeEach(async () => {
    f = await courseFixture()
    setTestDb(f.db)
    weekId = (await listWeeks(f.db, f.course))[0].id
    await setWeekReleased(f.db, weekId, true)
    const p = await createProblem(f.db, {
      courseCode: f.course.code,
      courseYear: f.course.year,
      courseSemester: f.course.semester,
      weekId,
      title: "P1",
    })
    problemId = p.id
  })

  afterEach(() => setTestDb(null))

  it("a TA of the course sees the Problem but may not change or delete it (403, #221)", async () => {
    const put = await PUT(req({ title: "changed", weekId, testCases: [] }, sessionFor(f.ta.email)), ctx())
    expect(put.status).toBe(403)
    const del = new NextRequest(
      `http://localhost/api/courses/${f.course.code}/${f.course.year}/${f.course.semester}/problems/${problemId}`,
      { method: "DELETE" }
    )
    del.cookies.set("session", sessionFor(f.ta.email))
    expect((await DELETE(del, ctx())).status).toBe(403)
    expect((await getProblemById(f.db, problemId))?.title).toBe("P1")
  })

  it("a TA may save an I/O Problem's Test Cases only; logged as the TA (#228)", async () => {
    await setTestCases(f.db, problemId, [{ input: "0", expectedOutput: "0", isHidden: false, score: 1, sortOrder: 0 }])
    await f.db.query(`UPDATE problems SET score = 1 WHERE id = $1::int`, [problemId])
    const res = await PUT(
      req({ testCases: [{ input: "1", expectedOutput: "2", isHidden: true, score: 1, sortOrder: 0 }] }, sessionFor(f.ta.email)),
      ctx()
    )
    expect(res.status).toBe(200)
    const stored = await getProblemById(f.db, problemId)
    expect(stored?.title).toBe("P1")
    expect(stored?.testCases.map((c) => [c.input, c.expectedOutput, c.isHidden, c.score])).toEqual([["1", "2", true, 1]])
    expect(stored?.score).toBe(1)
    const { rows } = await f.db.query<{ actor_id: number; detail: string }>(
      `SELECT actor_id, detail FROM user_logs WHERE action = 'problem.update' ORDER BY id DESC LIMIT 1`
    )
    expect(rows[0].actor_id).toBe(f.ta.id)
    expect(rows[0].detail).toBe("test case: แก้ชุดที่ใช้ร่วมกัน (1 ชุด)")
  })

  it("a TA may not change the Problem's max score (400) and nothing changes (#228)", async () => {
    await setTestCases(f.db, problemId, [{ input: "a", expectedOutput: "a", isHidden: false, score: 2, sortOrder: 0 }])
    await f.db.query(`UPDATE problems SET score = 2 WHERE id = $1::int`, [problemId])
    const res = await PUT(
      req({ testCases: [{ input: "b", expectedOutput: "b", isHidden: false, score: 3, sortOrder: 0 }] }, sessionFor(f.ta.email)),
      ctx()
    )
    expect(res.status).toBe(400)
    expect((await res.json()).errors.testCases).toContain("ต้องเท่ากับ 2")
    expect((await getProblemById(f.db, problemId))?.testCases.map((c) => c.input)).toEqual(["a"])
  })

  it("a TA's save with any other field is refused (403) and changes nothing (#228)", async () => {
    await setTestCases(f.db, problemId, [{ input: "a", expectedOutput: "a", isHidden: false, score: 1, sortOrder: 0 }])
    const res = await PUT(req({ testCases: [], title: "changed" }, sessionFor(f.ta.email)), ctx())
    expect(res.status).toBe(403)
    expect((await res.json()).error).toBe("ผู้ช่วยสอนแก้ได้เฉพาะ test case")
    const stored = await getProblemById(f.db, problemId)
    expect(stored?.title).toBe("P1")
    expect(stored?.testCases.map((c) => c.input)).toEqual(["a"])
  })

  it("a TA of another course may not save this course's Test Cases (403, #228)", async () => {
    const other = await createUser(f.db, { email: "ta2@kmitl.ac.th", name: "TA2" })
    await assignRole(f.db, other.id, "TA")
    const res = await PUT(req({ testCases: [] }, sessionFor(other.email)), ctx())
    expect(res.status).toBe(403)
  })

  it("a TA may not save a Unit Test Mode Problem (403, #228)", async () => {
    await f.db.query(`UPDATE problems SET problem_type = 'unit' WHERE id = $1::int`, [problemId])
    const res = await PUT(req({ testCases: [] }, sessionFor(f.ta.email)), ctx())
    expect(res.status).toBe(403)
  })

  it("a Student may not save Test Cases (403)", async () => {
    const stu = await createUser(f.db, { email: "stu228@kmitl.ac.th", name: "S" })
    await createEnrollment(f.db, {
      courseCode: f.course.code, courseYear: f.course.year, courseSemester: f.course.semester, userId: stu.id,
    })
    const res = await PUT(req({ testCases: [] }, sessionFor(stu.email)), ctx())
    expect(res.status).toBe(403)
  })

  it("rejects switching a problem to unit mode in a non-Python course (400)", async () => {
    await updateCourse(f.db, f.course, { nameTh: "ก", nameEn: "A", program: null, language: "c" })
    const res = await PUT(
      req({ title: "P1", weekId, problemType: "unit", unitTestCode: "assert x", testCases: [] }),
      ctx()
    )
    expect(res.status).toBe(400)
    expect((await res.json()).errors.problemType).toBeTruthy()
  })

  it("io mode: re-derives problem.score from the edited test-case scores (#66)", async () => {
    const res = await PUT(
      req({
        title: "P1",
        weekId,
        score: 10,
        testCases: [
          { input: "1", expectedOutput: "1", isHidden: false, score: 15, sortOrder: 0 },
          { input: "2", expectedOutput: "2", isHidden: false, score: 15, sortOrder: 1 },
          { input: "3", expectedOutput: "3", isHidden: true, score: 20, sortOrder: 2 },
        ],
      }),
      ctx()
    )
    expect(res.status).toBe(200)
    expect((await res.json()).problem.score).toBe(50)
    expect((await getProblemById(f.db, problemId))?.score).toBe(50)
  })

  it("omitting problemType on a unit problem validates and saves it as unit (#83)", async () => {
    // Was: validated as io (absent type → needs Test Cases → 400) while the
    // write kept the stored unit type.
    const unit = await createProblem(f.db, {
      courseCode: f.course.code,
      courseYear: f.course.year,
      courseSemester: f.course.semester,
      weekId,
      title: "U",
      score: 30,
      problemType: "unit",
      unitTestCode: "assert add(1, 2) == 3",
    })
    problemId = unit.id

    const res = await PUT(req({ title: "U edited" }), ctx())
    expect(res.status).toBe(200)
    const saved = await getProblemById(f.db, problemId)
    expect(saved).toMatchObject({
      title: "U edited",
      problemType: "unit",
      unitTestCode: "assert add(1, 2) == 3",
      score: 30,
      testCases: [],
    })
  })

  it("editing a unit problem's Unit Test Code down to no Test Item is 400, nothing saved (#171)", async () => {
    const unit = await createProblem(f.db, {
      courseCode: f.course.code,
      courseYear: f.course.year,
      courseSemester: f.course.semester,
      weekId,
      title: "U",
      problemType: "unit",
      unitTestCode: "assert f()",
    })
    problemId = unit.id

    const res = await PUT(req({ unitTestCode: "def f():\n    return 1" }), ctx())
    expect(res.status).toBe(400)
    expect((await res.json()).errors.unitTestCode).toBe(NO_TEST_ITEM_ERROR)
    expect((await getProblemById(f.db, problemId))?.unitTestCode).toBe("assert f()")
  })

  it("a unit problem never stores Test Cases, even when the body sends some (#83)", async () => {
    const unit = await createProblem(f.db, {
      courseCode: f.course.code,
      courseYear: f.course.year,
      courseSemester: f.course.semester,
      weekId,
      title: "U",
      problemType: "unit",
      unitTestCode: "assert f()",
    })
    problemId = unit.id

    const res = await PUT(
      req({ testCases: [{ input: "1", expectedOutput: "1", isHidden: false, sortOrder: 0 }] }),
      ctx()
    )
    expect(res.status).toBe(200)
    expect((await getProblemById(f.db, problemId))?.testCases).toEqual([])
  })

  it("an omitted deadline keeps its stored value (#83)", async () => {
    await setTestCases(f.db, problemId, [{ input: "1", expectedOutput: "1", isHidden: false, sortOrder: 0 }])
    await PUT(req({ dueAt: "2026-10-01T00:00:00.000Z", closeAt: "2026-10-02T00:00:00.000Z" }), ctx())

    const res = await PUT(req({ title: "Renamed" }), ctx())
    expect(res.status).toBe(200)
    const saved = await getProblemById(f.db, problemId)
    expect(saved?.title).toBe("Renamed")
    expect(saved?.dueAt).not.toBeNull()
    expect(saved?.closeAt).not.toBeNull()
    expect(saved?.testCases).toHaveLength(1)
  })

  it("404s an unknown problem before validating the body", async () => {
    problemId = 99999
    const res = await PUT(req({}), ctx())
    expect(res.status).toBe(404)
  })
})

describe("GET /api/courses/[code]/[year]/[semester]/problems/[pid] — student view (#71)", () => {
  let f: CourseFixture
  let problemId: number

  function get(email: string): Promise<Response> {
    const r = new NextRequest(
      `http://localhost/api/courses/${f.course.code}/${f.course.year}/${f.course.semester}/problems/${problemId}`
    )
    r.cookies.set("session", sessionFor(email))
    return GET(r, {
      params: Promise.resolve({
        code: f.course.code,
        year: String(f.course.year),
        semester: String(f.course.semester),
        pid: String(problemId),
      }),
    })
  }

  beforeEach(async () => {
    f = await courseFixture()
    setTestDb(f.db)
    const student = await createUser(f.db, { email: "stu@kmitl.ac.th", name: "S" })
    await assignRole(f.db, student.id, "Student")
    await createEnrollment(f.db, {
      courseCode: f.course.code,
      courseYear: f.course.year,
      courseSemester: f.course.semester,
      userId: student.id,
      studyGroup: "18",
    })
    const weekId = (await listWeeks(f.db, f.course))[0].id
    await setWeekReleased(f.db, weekId, true)
    problemId = (
      await createProblem(f.db, {
        courseCode: f.course.code,
        courseYear: f.course.year,
        courseSemester: f.course.semester,
        weekId,
        title: "P1",
        unitTestCode: "assert solve() == 'UNIT-SECRET'",
      })
    ).id
    await setTestCases(f.db, problemId, [
      { input: "1", expectedOutput: "one", isHidden: false, score: 10, sortOrder: 0 },
      { input: "HIDDEN-IN", expectedOutput: "HIDDEN-OUT", isHidden: true, score: 10, sortOrder: 1 },
    ])
  })

  afterEach(() => setTestDb(null))

  it("enrolled Student gets only visible test cases and no unit-test code", async () => {
    const res = await get("stu@kmitl.ac.th")
    expect(res.status).toBe(200)
    const { problem } = await res.json()
    expect(problem.testCases).toHaveLength(1)
    expect(problem.testCases[0].expectedOutput).toBe("one")
    expect(problem.unitTestCode).toBeUndefined()
    const text = JSON.stringify(problem)
    expect(text).not.toContain("HIDDEN")
    expect(text).not.toContain("UNIT-SECRET")
  })

  it("teaching staff get the full problem", async () => {
    for (const email of ["ins@kmitl.ac.th", "ta@kmitl.ac.th"]) {
      const { problem } = await (await get(email)).json()
      expect(problem.testCases).toHaveLength(2)
      expect(problem.unitTestCode).toContain("UNIT-SECRET")
    }
  })

  it("a Student of Group 18 gets only Group 18's visible cases of a Split Test Set (#225)", async () => {
    await setTestCases(f.db, problemId, [
      { input: "G17-IN", expectedOutput: "G17-OUT", isHidden: false, score: 1, sortOrder: 0, groupKey: "17" },
      { input: "G18-IN", expectedOutput: "G18-OUT", isHidden: false, score: 1, sortOrder: 1, groupKey: "18" },
    ])
    const { problem } = await (await get("stu@kmitl.ac.th")).json()
    expect(problem.testCases.map((tc: { input: string }) => tc.input)).toEqual(["G18-IN"])
    expect(JSON.stringify(problem)).not.toContain("G17")
  })
})

describe("PUT /api/courses/[code]/[year]/[semester]/problems/[pid] — Split Test Set (#225)", () => {
  let f: CourseFixture
  let problemId: number

  function put(body: unknown): Promise<Response> {
    const r = new NextRequest(
      `http://localhost/api/courses/${f.course.code}/${f.course.year}/${f.course.semester}/problems/${problemId}`,
      { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }
    )
    r.cookies.set("session", sessionFor(f.ins.email))
    return PUT(r, {
      params: Promise.resolve({
        code: f.course.code,
        year: String(f.course.year),
        semester: String(f.course.semester),
        pid: String(problemId),
      }),
    })
  }

  const tc = (groupKey: string, score: number, sortOrder: number) => ({
    input: groupKey, expectedOutput: groupKey, isHidden: false, score, sortOrder, groupKey,
  })

  beforeEach(async () => {
    f = await courseFixture()
    setTestDb(f.db)
    const weekId = (await listWeeks(f.db, f.course))[0].id
    problemId = (
      await createProblem(f.db, {
        courseCode: f.course.code, courseYear: f.course.year, courseSemester: f.course.semester, weekId, title: "P1",
      })
    ).id
    await setTestCases(f.db, problemId, [{ input: "", expectedOutput: "x", isHidden: false, score: 2, sortOrder: 0 }])
  })

  afterEach(() => setTestDb(null))

  it("saves each case's Group; the max score is one Group's total; logged", async () => {
    const res = await put({ testCases: [tc("17", 2, 0), tc("18", 1, 1), tc("18", 1, 2)] })
    expect(res.status).toBe(200)
    const stored = await getProblemById(f.db, problemId)
    expect(stored?.testCases.map((c) => c.groupKey)).toEqual(["17", "18", "18"])
    expect(stored?.score).toBe(2)
    const { rows } = await f.db.query<{ detail: string }>(
      `SELECT detail FROM user_logs WHERE action = 'problem.update' ORDER BY id DESC LIMIT 1`
    )
    expect(rows[0].detail).toContain("กลุ่ม 17, กลุ่ม 18")
  })

  it("refuses a Split set with no cases for a Roster Group (400)", async () => {
    const stu = await createUser(f.db, { email: "s19@kmitl.ac.th", name: "S19" })
    await createEnrollment(f.db, {
      courseCode: f.course.code, courseYear: f.course.year, courseSemester: f.course.semester,
      userId: stu.id, studyGroup: "19",
    })
    const res = await put({ testCases: [tc("17", 1, 0), tc("18", 1, 1)] })
    expect(res.status).toBe(400)
    expect((await res.json()).errors.testCases).toBe("กลุ่ม 19 ยังไม่มี test case")
  })

  it("refuses unequal Group totals (400) and changes nothing", async () => {
    const res = await put({ testCases: [tc("17", 2, 0), tc("18", 1, 1)] })
    expect(res.status).toBe(400)
    expect((await res.json()).errors.testCases).toContain("คะแนนรวมของแต่ละกลุ่มต้องเท่ากัน")
    const stored = await getProblemById(f.db, problemId)
    expect(stored?.testCases.map((c) => c.groupKey)).toEqual([""])
  })
  it("Split → Shared keeps only the chosen Group's cases; logged (#226)", async () => {
    await put({ testCases: [tc("17", 1, 0), tc("18", 1, 1)] })
    const res = await put({ testCases: [{ ...tc("", 1, 0), input: "17", expectedOutput: "17" }] })
    expect(res.status).toBe(200)
    const stored = await getProblemById(f.db, problemId)
    expect(stored?.testCases.map((c) => [c.input, c.groupKey])).toEqual([["17", ""]])
    const { rows } = await f.db.query<{ detail: string }>(
      `SELECT detail FROM user_logs WHERE action = 'problem.update' ORDER BY id DESC LIMIT 1`
    )
    expect(rows[0].detail).toContain("เปลี่ยนจากแยกตามกลุ่มเป็นใช้ร่วมกัน")
  })
})
