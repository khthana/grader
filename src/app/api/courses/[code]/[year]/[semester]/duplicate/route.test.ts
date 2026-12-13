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
import { parseLabPack } from "@/lib/labs/pack"
import { addLabVersion, createLab, getLabForCourse, listLabs, setLabReleased } from "@/lib/labs/repository"
import { processNextRun } from "@/lib/labs/queue"
import { saveLabWindows } from "@/lib/labs/windows"
import { saveLabExtension } from "@/lib/labs/extensions"
import { createLabSubmission } from "@/lib/labs/submissions"
import { saveManualScores } from "@/lib/labs/manual-repository"
import { setTestLabRunner, RunnerUnavailableError } from "@/lib/labs/runner"
import { fakeLabRunner, samplePackJson, samplePackZip, TEST_IDENTITY, zipPack } from "@/lib/test-support/lab"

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

  describe("Labs (#167)", () => {
    const target = () => ({ code: f.course.code, year: f.course.year, semester: 2 })
    let labId: number

    beforeEach(async () => {
      await updateCourse(f.db, f.course, {
        nameTh: f.course.nameTh,
        nameEn: f.course.nameEn,
        language: "cpp",
        features: { syllabus: true, materials: true, quizzes: false, programming: true, "graded-quiz": true, lab: true, "usecase-game": false },
        labCategory: { scaleTo: 20, dropLowest: 1 },
      })
      const parsed = parseLabPack(samplePackZip())
      if (!parsed.ok) throw new Error("pack")
      const week3 = (await listWeeks(f.db, f.course))[2]
      labId = (await createLab(f.db, f.course, { weekId: week3.id, bundle: parsed, createdBy: f.ins.id })).labId
      expect(await processNextRun(f.db, fakeLabRunner(), new Date())).toMatchObject({ kind: "fixtures", outcome: "done" })
      // Everything the copy must leave behind: a window, an Extension, a submission
      // with manual scores, the release and an older Version.
      const student = (await f.db.query(`SELECT id FROM users WHERE email = 'stu@kmitl.ac.th'`)).rows[0].id as number
      const now = new Date()
      const later = new Date(now.getTime() + 3_600_000)
      await saveLabWindows(f.db, labId, [{ groupKey: "", opensAt: now, dueAt: later, closesAt: later }])
      await saveLabExtension(f.db, labId, student, { opensAt: now, dueAt: null, closesAt: later, reason: "ป่วย" }, f.ins.id)
      const lab = (await getLabForCourse(f.db, f.course, labId))!
      const sid = await createLabSubmission(f.db, {
        labId,
        versionId: lab.currentVersionId,
        userId: student,
        files: { "lab.cpp": { text: "int main() {}\n", sha256: "x" } },
        submittedAt: now,
        isLate: false,
      })
      await processNextRun(f.db, fakeLabRunner(), new Date())
      await saveManualScores(f.db, sid, { scores: { R5: 2 } }, { actorId: f.ins.id, now })
      await setLabReleased(f.db, f.course, labId, now)
      await addLabVersion(f.db, labId, { bundle: parsed, createdBy: f.ins.id }) // pending, not current
    })
    afterEach(() => setTestLabRunner(null))

    async function duplicate() {
      const res = await POST(req({ year: f.course.year, semester: 2 }, sessionFor(f.ins.email)), ctx())
      expect(res.status).toBe(201)
      const [copy] = await listLabs(f.db, target())
      return copy
    }
    const targetRuns = async (copyId: number) =>
      (
        await f.db.query(
          `SELECT r.kind, r.status FROM lab_runs r JOIN lab_versions v ON v.id = r.lab_version_id WHERE v.lab_id = $1::int`,
          [copyId]
        )
      ).rows

    it("the Runner on the identity the source passed on: the current Version → Version 1, passed at once; nothing else copied", async () => {
      setTestLabRunner(fakeLabRunner())
      const copy = await duplicate()
      expect(copy).toMatchObject({ title: "Lab ตัวอย่าง", versionNo: 1, fixturesStatus: "passed", recheckStatus: null, releasedAt: null })
      expect(await targetRuns(copy.id)).toEqual([])

      const detail = (await getLabForCourse(f.db, target(), copy.id))!
      expect(detail.versions).toHaveLength(1)
      expect(detail.versions[0]).toMatchObject({ versionNo: 1, identity: TEST_IDENTITY })
      // Week by number.
      expect((await listWeeks(f.db, target())).find((w) => w.id === detail.weekId)?.weekNo).toBe(3)
      for (const table of ["lab_windows", "lab_extensions", "lab_submissions"])
        expect((await f.db.query(`SELECT 1 FROM ${table} WHERE lab_id = $1::int`, [copy.id])).rows).toEqual([])
      expect(
        (await f.db.query(`SELECT 1 FROM lab_manual_scores m JOIN lab_submissions s ON s.id = m.submission_id WHERE s.lab_id = $1::int`, [copy.id])).rows
      ).toEqual([])

      // The Course setting goes with it: the Lab switch and the Lab Category Score.
      const course = (await getCourseByKey(f.db, target()))!
      expect(course.features).toMatchObject({ lab: true, quizzes: false })
      expect(course.labCategory).toEqual({ scaleTo: 20, dropLowest: 1 })
    })

    it("another Runner Identity: the copy's Fixtures are pending and queued for a check", async () => {
      setTestLabRunner(fakeLabRunner({}, { identity: { ...TEST_IDENTITY, compiler: "g++ 14" } }))
      const copy = await duplicate()
      expect(copy).toMatchObject({ versionNo: 1, fixturesStatus: "pending" })
      expect(await targetRuns(copy.id)).toEqual([{ kind: "fixtures", status: "queued" }])
      const detail = (await getLabForCourse(f.db, target(), copy.id))!
      expect(detail.versions[0].identity).toBeNull()
    })

    it("the Runner unreachable: checked again too — the duplication still succeeds", async () => {
      setTestLabRunner({
        ...fakeLabRunner(),
        identity: async () => {
          throw new RunnerUnavailableError("ECONNREFUSED")
        },
      })
      const copy = await duplicate()
      expect(copy.fixturesStatus).toBe("pending")
      expect(await targetRuns(copy.id)).toEqual([{ kind: "fixtures", status: "queued" }])
    })

    it("copies the current Version, not the newest: a Version 3 not yet passed stays behind", async () => {
      // Version 2 (pending from beforeEach) passes and becomes current; then a Version 3 with another overlay waits.
      expect(await processNextRun(f.db, fakeLabRunner(), new Date())).toMatchObject({ kind: "fixtures", outcome: "done" })
      const other = parseLabPack(
        zipPack({
          "pack.json": samplePackJson(),
          "overlay/check.cpp": "// another version\n",
          "fixtures/01.cpp": "int main() {}\n",
          "fixtures/expected.json": { "01.cpp": { "steps.build.ok": true } },
        })
      )
      if (!other.ok) throw new Error("pack")
      await addLabVersion(f.db, labId, { bundle: other, createdBy: f.ins.id })
      const source = (await getLabForCourse(f.db, f.course, labId))!
      expect(source.versionNo).toBe(2)

      setTestLabRunner(fakeLabRunner())
      const copy = await duplicate()
      const overlay = async (versionId: number) =>
        (await f.db.query(`SELECT overlay FROM lab_versions WHERE id = $1::int`, [versionId])).rows[0].overlay
      expect(await overlay(copy.currentVersionId)).toEqual(await overlay(source.currentVersionId))
      expect(await overlay(copy.currentVersionId)).not.toEqual(await overlay(source.versions[0].id))
      expect(copy).toMatchObject({ versionNo: 1, fixturesStatus: "passed" })
    })

    it("a Lab switched off is copied switched off", async () => {
      await updateCourse(f.db, f.course, {
        nameTh: f.course.nameTh,
        nameEn: f.course.nameEn,
        features: { syllabus: true, materials: true, quizzes: true, programming: true, "graded-quiz": true, lab: false, "usecase-game": true },
      })
      setTestLabRunner(fakeLabRunner())
      await duplicate()
      expect((await getCourseByKey(f.db, target()))!.features.lab).toBe(false)
    })

    it("copies Labs in the same transaction — a failure copying a Version rolls back", async () => {
      setTestLabRunner(fakeLabRunner())
      expect(await duplicateFailingOn(/INSERT INTO lab_versions/)).toContain("INSERT INTO labs")
    })
  })
})
