import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { NextRequest } from "next/server"
import { POST } from "./route"
import { createUser, assignRole } from "@/lib/users/repository"
import { createEnrollment } from "@/lib/enrollments/repository"
import { listWeeks } from "@/lib/weeks/repository"
import { listCourseInstructors, createCourse, getCourseByKey, updateCourse, assignInstructor } from "@/lib/courses/repository"
import { courseFixture, setTestDb, sessionFor } from "@/lib/test-support/db"
import type { PoolLike } from "@/lib/db"
import type { CourseFixture, Queryable } from "@/lib/test-support/db"
import { seedQuiz } from "@/lib/test-support/quiz"
import { EMPTY_SYLLABUS } from "@/lib/syllabus/draft"
import { saveSyllabus } from "@/lib/syllabus/repository"
import { saveMaterial } from "@/lib/materials/repository"
import { createAttachment, findMaterialId } from "@/lib/materials/attachments/repository"
import { seedGradedQuiz } from "@/lib/test-support/graded-quiz"

describe("POST /api/courses/[code]/[year]/[semester]/duplicate", () => {
  let f: CourseFixture
  let studentSession: string

  function req(body: unknown, session?: string): NextRequest {
    const r = new NextRequest(
      `http://localhost/api/courses/${f.course.code}/${f.course.year}/${f.course.semester}/duplicate`,
      { method: "POST", body: JSON.stringify(body) }
    )
    if (session) r.cookies.set("session", session)
    return r
  }

  function ctx() {
    return {
      params: Promise.resolve({
        code: f.course.code,
        year: String(f.course.year),
        semester: String(f.course.semester),
      }),
    }
  }

  beforeEach(async () => {
    f = await courseFixture()
    setTestDb(f.db)
    const student = await createUser(f.db, { email: "stu@kmitl.ac.th", name: "Stu" })
    await assignRole(f.db, student.id, "Student")
    await createEnrollment(f.db, {
      courseCode: f.course.code,
      courseYear: f.course.year,
      courseSemester: f.course.semester,
      userId: student.id,
    })
    studentSession = sessionFor("stu@kmitl.ac.th")
  })

  afterEach(() => setTestDb(null))

  it("Instructor duplicates the offering — 201 with copied weeks and instructors", async () => {
    const res = await POST(req({ year: f.course.year, semester: 2 }, sessionFor(f.ins.email)), ctx())
    expect(res.status).toBe(201)
    const body = await res.json()
    expect(body.course.semester).toBe(2)

    const target = { code: f.course.code, year: f.course.year, semester: 2 }
    expect(await listWeeks(f.db, target)).toHaveLength(6)
    const staff = await listCourseInstructors(f.db, target)
    expect(staff.map((s) => s.id)).toContain(f.ins.id)
  })

  it("forbids a TA (not a course manager) — 403", async () => {
    const res = await POST(req({ year: f.course.year, semester: 2 }, sessionFor(f.ta.email)), ctx())
    expect(res.status).toBe(403)
  })

  it("forbids an enrolled Student — 403", async () => {
    const res = await POST(req({ year: f.course.year, semester: 2 }, studentSession), ctx())
    expect(res.status).toBe(403)
  })

  it("rejects an unauthenticated request — 401", async () => {
    const res = await POST(req({ year: f.course.year, semester: 2 }), ctx())
    expect(res.status).toBe(401)
  })

  it("returns 409 when the target offering already exists", async () => {
    await createCourse(f.db, {
      code: f.course.code,
      year: f.course.year,
      semester: 2,
      nameTh: "ของเดิม",
      nameEn: "Existing",
    })
    const res = await POST(req({ year: f.course.year, semester: 2 }, sessionFor(f.ins.email)), ctx())
    expect(res.status).toBe(409)
  })

  it("duplicates from a stored semester-3 Course to semester 1 or 2 (#153)", async () => {
    f.course = await createCourse(f.db, { code: "C03", year: 2566, semester: 3, nameTh: "เก่า", nameEn: "Old" })
    await assignInstructor(f.db, f.course, f.ins.id)
    const res = await POST(req({ year: 2567, semester: 1 }, sessionFor(f.ins.email)), ctx())
    expect(res.status).toBe(201)
    expect(await getCourseByKey(f.db, { code: "C03", year: 2567, semester: 1 })).not.toBeNull()
  })

  it("returns 400 for an invalid target semester — semester 3 included (#153)", async () => {
    for (const semester of [5, 3]) {
      const res = await POST(req({ year: f.course.year, semester }, sessionFor(f.ins.email)), ctx())
      expect(res.status).toBe(400)
      expect(await getCourseByKey(f.db, { code: f.course.code, year: f.course.year, semester })).toBeNull()
    }
  })

  it("returns 400 when the target equals the source", async () => {
    const res = await POST(
      req({ year: f.course.year, semester: f.course.semester }, sessionFor(f.ins.email)),
      ctx()
    )
    expect(res.status).toBe(400)
  })

  // pg-mem accepts BEGIN / ROLLBACK but doesn't undo writes, so "nothing left
  // behind" can't be read back from the DB. Instead: every write must run on the
  // transaction's connection, and a failure part-way must end it with ROLLBACK.
  async function duplicateFailingOn(failOn: RegExp) {
    const real = f.db as Queryable & PoolLike
    const log: [via: "pool" | "tx", sql: string][] = []
    const recording = {
      query: (text: string, params?: unknown[]) => {
        log.push(["pool", text])
        return real.query(text, params)
      },
      connect: async () => {
        const client = await real.connect()
        return {
          query: (text: string, params?: unknown[]) => {
            log.push(["tx", text])
            if (failOn.test(text)) throw new Error("boom")
            return client.query(text, params)
          },
          release: () => client.release(),
        }
      },
    }
    setTestDb(recording as unknown as Queryable)

    await expect(POST(req({ year: 2568, semester: 1 }, sessionFor(f.ins.email)), ctx())).rejects.toThrow("boom")

    const tx = log.filter(([via]) => via === "tx").map(([, sql]) => sql.trim().split(/\s+/).slice(0, 3).join(" "))
    expect(tx[0]).toBe("BEGIN")
    expect(tx).toContain("INSERT INTO courses")
    expect(tx.at(-1)).toBe("ROLLBACK")
    expect(tx).not.toContain("COMMIT")
    // Every write went through the transaction's connection, none through the pool.
    expect(log.filter(([via, sql]) => via === "pool" && /^\s*(INSERT|UPDATE|DELETE)/i.test(sql))).toEqual([])
    return tx
  }

  it("copies inside one transaction — a failure part-way (copying Quiz questions) rolls back", async () => {
    await seedQuiz(f.db, f.course)
    expect(await duplicateFailingOn(/INSERT INTO quiz_questions/)).toContain("INSERT INTO quizzes")
  })

  it("copies the Syllabus in the same transaction — a failure copying it rolls back (#103)", async () => {
    await seedQuiz(f.db, f.course)
    await saveSyllabus(
      f.db,
      f.course,
      {
        ...EMPTY_SYLLABUS,
        credits: "3",
        plan: [{ weekNo: 1, topic: "แนะนำวิชา", detail: "" }],
        assessments: [{ name: "สอบ", weight: 100, note: "" }],
      },
      f.ins.id
    )
    const tx = await duplicateFailingOn(/INSERT INTO syllabus_assessments/)
    expect(tx).toContain("INSERT INTO quizzes")
    expect(tx).toContain("INSERT INTO course_syllabi")
    expect(tx).toContain("INSERT INTO syllabus_plan_entries")
  })

  it("copies Teaching Materials in the same transaction — a failure copying them rolls back (#112)", async () => {
    // A Syllabus too, so the test shows the copy before the Materials ran on the transaction.
    await saveSyllabus(f.db, f.course, { ...EMPTY_SYLLABUS, plan: [{ weekNo: 1, topic: "Intro", detail: "" }] }, f.ins.id)
    await saveMaterial(f.db, f.course, { weekNo: 1, kind: "slides" }, "s", f.ins.id)
    await saveMaterial(f.db, f.course, { weekNo: 9, kind: "lab" }, "l", f.ins.id)
    const tx = await duplicateFailingOn(/INSERT INTO teaching_materials/)
    expect(tx).toContain("INSERT INTO course_syllabi")
  })

  it("copies Attachments in the same transaction — a failure copying them rolls back (#117)", async () => {
    await saveMaterial(f.db, f.course, { weekNo: 1, kind: "slides" }, "s", f.ins.id)
    const materialId = (await findMaterialId(f.db, f.course, { weekNo: 1, kind: "slides" }))!
    const file = { name: "a.pdf", contentType: "application/pdf", sizeBytes: 1, sha256: "a".repeat(64) }
    await createAttachment(f.db, materialId, file, f.ins.id)
    expect(await duplicateFailingOn(/INSERT INTO material_attachments/)).toContain("INSERT INTO teaching_materials")
  })

  it("copies Graded Quizzes in the same transaction — a failure copying a Version rolls back (#147)", async () => {
    await updateCourse(f.db, f.course, { nameTh: f.course.nameTh, nameEn: f.course.nameEn, language: "cpp" })
    await seedQuiz(f.db, f.course)
    await seedGradedQuiz(f.db, f.course, f.ins.id)
    const tx = await duplicateFailingOn(/INSERT INTO graded_quiz_versions/)
    expect(tx).toContain("INSERT INTO quizzes")
    expect(tx).toContain("INSERT INTO graded_quizzes")
  })
})
