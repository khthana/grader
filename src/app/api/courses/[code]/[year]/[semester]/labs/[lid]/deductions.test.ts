import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { NextRequest, type NextResponse } from "next/server"
import { PUT as SET_WINDOWS } from "./windows/route"
import { POST as SUBMIT } from "./submit/route"
import { PUT as RELEASE } from "./release/route"
import { PUT as SET_CATEGORY } from "./category/route"
import { GET as REVIEW } from "./review/route"
import { GET as REVIEW_ONE } from "./review/[userId]/route"
import { GET as STUDENT_PAGE } from "./submissions/route"
import { GET as RESULTS_CSV } from "./results.csv/route"
import { PUT as LOWER, DELETE as RESTORE } from "./deductions/[userId]/route"
import { GET as GRADEBOOK } from "../../gradebook/route"
import { courseFixture, setTestDb, sessionFor, type CourseFixture } from "@/lib/test-support/db"
import { getCourseByKey, updateCourse } from "@/lib/courses/repository"
import { assignRole, createUser } from "@/lib/users/repository"
import { createEnrollment } from "@/lib/enrollments/repository"
import { listLogs } from "@/lib/logs"
import { parseLabPack } from "@/lib/labs/pack"
import { createLab } from "@/lib/labs/repository"
import { processNextRun } from "@/lib/labs/queue"
import { loadLabSection } from "@/lib/labs/scores-loader"
import { saveAttemptAnswers } from "@/lib/graded-quizzes/attempt-repository"
import { fakeLabRunner, samplePackZip } from "@/lib/test-support/lab"
import { seedAttempt, seedMilestoneCheck, setSittingWindow } from "@/lib/test-support/graded-quiz"

type Handler = (req: NextRequest, ctx: { params: Promise<never> }) => Promise<NextResponse>
type Section = { students: { userId: number; scores: Record<number, number | null>; pending: Record<number, number> }[] }

const HOUR = 3_600_000
const ago = (ms: number) => new Date(Date.now() - ms).toISOString()
const later = (ms: number) => new Date(Date.now() + ms).toISOString()

// The Milestone Deduction (#220) on a released Project Milestone: Ann passes
// its Milestone Check (1/1), Ben never sits it. Both send the same work.
describe("Milestone Deduction (#220)", () => {
  let f: CourseFixture
  let labId: number
  const ann = "ann@kmitl.ac.th"
  const ben = "ben@kmitl.ac.th"
  const ids: Record<string, number> = {}

  const ctx = (params: Record<string, string> = {}) => ({
    params: Promise.resolve({
      code: f.course.code,
      year: String(f.course.year),
      semester: String(f.course.semester),
      lid: String(labId),
      ...params,
    }) as Promise<never>,
  })
  const req = (email: string, init: { method?: string; body?: BodyInit } = {}) => {
    const r = new NextRequest("http://localhost/api/x", init)
    r.cookies.set("session", sessionFor(email))
    return r
  }
  const call = async (handler: Handler, email: string, opts: { method?: string; body?: unknown; params?: Record<string, string> } = {}) => {
    const res = await handler(
      req(email, { method: opts.method ?? "GET", body: opts.body === undefined ? undefined : JSON.stringify(opts.body) }),
      ctx(opts.params)
    )
    return { status: res.status, body: res.headers.get("content-type")?.includes("json") ? await res.json() : await res.text() }
  }
  const lower = (who: string, body: unknown, email = f.ins.email) =>
    call(LOWER as Handler, email, { method: "PUT", body, params: { userId: String(ids[who]) } })
  const project = async () => (await call(GRADEBOOK as Handler, f.ins.email)).body.project as Section
  const scoreOf = async (who: string) => (await project()).students.find((s) => s.userId === ids[who])!.scores[labId]

  async function sitCheck(quizId: number, who: string) {
    const a = await seedAttempt(f.db, f.course, quizId, ids[who], { startedMinAgo: 90, deadlineInMs: 600_000 })
    await saveAttemptAnswers(f.db, a.id, { E1: "B", E2: "ตอบ" } as never)
    await f.db.query(`UPDATE graded_attempts SET deadline_at = $2 WHERE id = $1`, [a.id, new Date(Date.now() - 70 * 60_000)])
  }

  beforeEach(async () => {
    f = await courseFixture()
    setTestDb(f.db)
    await updateCourse(f.db, f.course, {
      nameTh: f.course.nameTh,
      nameEn: f.course.nameEn,
      language: "cpp",
      projectCategory: { scaleTo: 10, dropLowest: 0 },
    })
    for (const [email, idCode] of [[ann, "65010001"], [ben, "65010002"]]) {
      const u = await createUser(f.db, { email, name: email, idCode })
      await assignRole(f.db, u.id, "Student")
      await createEnrollment(f.db, { courseCode: f.course.code, courseYear: f.course.year, courseSemester: f.course.semester, userId: u.id, studyGroup: "1" })
      ids[email] = u.id
    }
    const parsed = parseLabPack(samplePackZip())
    if (!parsed.ok) throw new Error("pack")
    labId = (await createLab(f.db, f.course, { weekId: null, bundle: parsed, createdBy: f.ins.id })).labId
    await processNextRun(f.db, fakeLabRunner(), new Date())
    await call(SET_CATEGORY as Handler, f.ins.email, { method: "PUT", body: { category: "project" } })
    await call(SET_WINDOWS as Handler, f.ins.email, {
      method: "PUT",
      body: { windows: [{ groupKey: "1", opensAt: ago(HOUR), dueAt: later(HOUR), closesAt: later(2 * HOUR) }] },
    })
    for (const email of [ann, ben]) {
      const form = new FormData()
      form.set("lab.cpp", new File(["#include <string>\nstd::string s;\nint main() {}\n// ใช้ string เก็บชื่อ\n"], "lab.cpp"))
      expect((await (SUBMIT as Handler)(req(email, { method: "POST", body: form }), ctx())).status).toBe(201)
      await processNextRun(f.db, fakeLabRunner(), new Date())
    }
  })
  afterEach(() => setTestDb(null))

  async function withClosedCheck() {
    const quizId = await seedMilestoneCheck(f.db, f.course, f.ins.id, labId)
    await setSittingWindow(f.db, quizId, "1", "closed")
    await sitCheck(quizId, ann)
    return quizId
  }

  it("a Milestone with no Check takes nothing off anyone", async () => {
    await call(RELEASE as Handler, f.ins.email, { method: "PUT", body: { released: true } })
    const full = await scoreOf(ann)
    expect(full).toBeGreaterThan(0)
    expect(await scoreOf(ben)).toBe(full)
    const rows = (await call(REVIEW as Handler, f.ins.email)).body.rows as { deduction: { status: string } }[]
    expect(rows.map((r) => r.deduction.status)).toEqual(["none", "none"])
  })

  it("passed → 0%; not taken → 30% in the Gradebook, the Scorebook and the CSV", async () => {
    await withClosedCheck()
    await call(RELEASE as Handler, f.ins.email, { method: "PUT", body: { released: true } })
    const full = (await scoreOf(ann))!
    expect(await scoreOf(ben)).toBeCloseTo(full * 0.7)

    const course = (await getCourseByKey(f.db, f.course))!
    const mine = await loadLabSection(f.db, course, { userId: ids[ben], category: "project" })
    expect(mine.students[0].scores[labId]).toBeCloseTo(full * 0.7)

    // The review table and page show the total after it.
    const rows = (await call(REVIEW as Handler, f.ins.email)).body.rows as { userId: number; milestoneTotal: number }[]
    expect(rows.find((r) => r.userId === ids[ben])!.milestoneTotal).toBeCloseTo(full * 0.7)
    const one = (await call(REVIEW_ONE as Handler, f.ins.email, { params: { userId: String(ids[ben]) } })).body
    expect(one.milestoneTotal).toBeCloseTo(full * 0.7)

    const csv = (await call(RESULTS_CSV as Handler, f.ins.email)).body as string
    expect(csv).toContain("หักรายบุคคล")
    expect(csv).toContain("ไม่ได้สอบ")
    expect(csv).toContain("หัก 30%")
  })

  it("while the Sitting is open: waiting, nothing taken off, the score marked not final", async () => {
    const quizId = await seedMilestoneCheck(f.db, f.course, f.ins.id, labId)
    await setSittingWindow(f.db, quizId, "1", "open")
    await call(RELEASE as Handler, f.ins.email, { method: "PUT", body: { released: true } })
    const section = await project()
    const [a, b] = [ids[ann], ids[ben]].map((id) => section.students.find((s) => s.userId === id)!)
    expect(b.scores[labId]).toBe(a.scores[labId])
    // Every manual item unscored, plus the Check still to come.
    const manualItems = (await call(REVIEW as Handler, f.ins.email)).body.items.length
    expect(b.pending[labId]).toBe(manualItems + 1)
    const review = (await call(REVIEW_ONE as Handler, f.ins.email, { params: { userId: String(ids[ben]) } })).body
    expect(review.deduction).toMatchObject({ status: "waiting", adjustable: false })
    expect((await lower(ben, { percent: 0, reason: "ลาป่วย" })).status).toBe(409)
  })

  it("a manager lowers a 30% with a reason (logged) and puts it back; a passed 0% is locked; a TA cannot", async () => {
    await withClosedCheck()
    await call(RELEASE as Handler, f.ins.email, { method: "PUT", body: { released: true } })
    const full = (await scoreOf(ann))!

    expect((await lower(ben, { percent: 0, reason: "ลาป่วย" }, f.ta.email)).status).toBe(403)
    expect((await lower(ben, { percent: 0, reason: "  " })).status).toBe(400)
    expect((await lower(ben, { percent: 30, reason: "x" })).status).toBe(400)
    expect((await lower(ben, { percent: 15, reason: "x" })).status).toBe(400)
    expect((await lower(ann, { percent: 0, reason: "x" })).status).toBe(409)

    const res = await lower(ben, { percent: 10, reason: "ลาป่วย" })
    expect(res.status).toBe(200)
    expect(res.body.deduction).toMatchObject({ status: "failed", percent: 10, reason: "ลาป่วย" })
    expect(await scoreOf(ben)).toBeCloseTo(full * 0.9)

    const back = await call(RESTORE as Handler, f.ins.email, { method: "DELETE", params: { userId: String(ids[ben]) } })
    expect(back.body.deduction).toMatchObject({ percent: 30, reason: null })
    expect(await scoreOf(ben)).toBeCloseTo(full * 0.7)

    const { logs } = await listLogs(f.db, { action: "lab.deduction", page: 1, pageSize: 10 })
    expect(logs.map((l) => l.detail).reverse()).toEqual([
      "65010002: หัก 30% → 10% เหตุผล: ลาป่วย",
      "65010002: หัก 10% → 30% (ยกเลิกการปรับ)",
    ])
  })

  it("a Student sees their Check score, deduction and reason only after the Result Release", async () => {
    await withClosedCheck()
    await lower(ben, { percent: 0, reason: "ลาป่วย" })
    const page = async (who: string) => (await call(STUDENT_PAGE as Handler, who)).body
    expect((await page(ben)).deduction).toBeNull()

    await call(RELEASE as Handler, f.ins.email, { method: "PUT", body: { released: true } })
    const full = (await scoreOf(ann))!
    expect((await page(ben)).deduction).toEqual({ status: "failed", percent: 0, reason: "ลาป่วย", check: null, total: full })
    expect((await page(ann)).deduction).toEqual({ status: "passed", percent: 0, reason: null, check: { earned: 1, max: 1 }, total: full })
    await call(RESTORE as Handler, f.ins.email, { method: "DELETE", params: { userId: String(ids[ben]) } })
    expect((await page(ben)).deduction.total).toBeCloseTo(full * 0.7)
  })

  it("a Lab that isn't a Project Milestone has no deduction and refuses one", async () => {
    await withClosedCheck()
    await call(SET_CATEGORY as Handler, f.ins.email, { method: "PUT", body: { category: "lab" } })
    const rows = (await call(REVIEW as Handler, f.ins.email)).body.rows as { deduction: unknown }[]
    expect(rows.every((r) => r.deduction === null)).toBe(true)
    expect((await lower(ben, { percent: 0, reason: "x" })).status).toBe(400)
  })
})
