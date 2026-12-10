import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { NextRequest, type NextResponse } from "next/server"
import { PUT as SET_WINDOWS } from "./windows/route"
import { POST as SUBMIT } from "./submit/route"
import { PUT as RELEASE } from "./release/route"
import { PUT as SET_CATEGORY } from "./category/route"
import { GET as GRADEBOOK } from "../../gradebook/route"
import { courseFixture, setTestDb, sessionFor, type CourseFixture } from "@/lib/test-support/db"
import { getCourseByKey, updateCourse } from "@/lib/courses/repository"
import { assignRole, createUser } from "@/lib/users/repository"
import { createEnrollment } from "@/lib/enrollments/repository"
import { listLogs } from "@/lib/logs"
import { parseLabPack } from "@/lib/labs/pack"
import { createLab, getLabForCourse, listLabs } from "@/lib/labs/repository"
import { processNextRun } from "@/lib/labs/queue"
import { loadLabSection } from "@/lib/labs/scores-loader"
import { duplicateCourseOffering } from "@/lib/courses/duplicate"
import { fakeLabRunner, samplePackJson, samplePackZip } from "@/lib/test-support/lab"

type Handler = (req: NextRequest, ctx: { params: Promise<never> }) => Promise<NextResponse>
type Section = {
  quizzes: { id: number }[]
  settings: { scaleTo: number }
  students: { userId: number; category: number; scores: Record<number, number | null> }[]
}

const HOUR = 3_600_000
const ago = (ms: number) => new Date(Date.now() - ms).toISOString()
const later = (ms: number) => new Date(Date.now() + ms).toISOString()

// Project Milestone flag + Project Category Score (#213), on an ordinary upload
// Lab. The sample pack: max 10.
describe("Project Milestone flag and Project Category Score (#213)", () => {
  let f: CourseFixture
  let labId: number
  const ann = "ann@kmitl.ac.th"
  let annId: number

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
    return { status: res.status, body: await res.json() }
  }
  const mark = (category: unknown, email = f.ins.email) => call(SET_CATEGORY as Handler, email, { method: "PUT", body: { category } })
  const gradebook = async () =>
    (await call(GRADEBOOK as Handler, f.ins.email, { params: {} })).body as { lab: Section | null; project: Section | null }

  beforeEach(async () => {
    f = await courseFixture()
    setTestDb(f.db)
    await updateCourse(f.db, f.course, {
      nameTh: f.course.nameTh,
      nameEn: f.course.nameEn,
      language: "cpp",
      labCategory: { scaleTo: 10, dropLowest: 0 },
      projectCategory: { scaleTo: 15, dropLowest: 0 },
    })
    const u = await createUser(f.db, { email: ann, name: ann, idCode: "65010001" })
    await assignRole(f.db, u.id, "Student")
    await createEnrollment(f.db, { courseCode: f.course.code, courseYear: f.course.year, courseSemester: f.course.semester, userId: u.id, studyGroup: "1" })
    annId = u.id
    const parsed = parseLabPack(samplePackZip())
    if (!parsed.ok) throw new Error("pack")
    labId = (await createLab(f.db, f.course, { weekId: null, bundle: parsed, createdBy: f.ins.id })).labId
    await processNextRun(f.db, fakeLabRunner(), new Date())
    await call(SET_WINDOWS as Handler, f.ins.email, {
      method: "PUT",
      body: { windows: [{ groupKey: "1", opensAt: ago(HOUR), dueAt: later(HOUR), closesAt: later(2 * HOUR) }] },
    })
  })
  afterEach(() => setTestDb(null))

  it("a manager marks a Lab as a Project Milestone and back; logged; a TA cannot; a bad value → 400", async () => {
    expect((await getLabForCourse(f.db, f.course, labId))?.category).toBe("lab")
    expect((await mark("project", f.ta.email)).status).toBe(403)
    expect((await mark("quiz")).status).toBe(400)

    expect((await mark("project")).body).toEqual({ category: "project" })
    expect((await getLabForCourse(f.db, f.course, labId))?.category).toBe("project")
    await mark("project") // unchanged: no second log
    await mark("lab")
    expect((await getLabForCourse(f.db, f.course, labId))?.category).toBe("lab")

    const { logs } = await listLogs(f.db, { action: "lab.update", page: 1, pageSize: 10 })
    expect(logs.map((l) => l.detail).reverse()).toEqual([
      expect.stringContaining("Lab → งานโปรเจกต์ (Project Milestone)"),
      expect.stringContaining("งานโปรเจกต์ (Project Milestone) → Lab"),
    ])
  })

  it("a released Milestone leaves the Lab section and counts in the Project one, by its own setting", async () => {
    const form = new FormData()
    form.set("lab.cpp", new File(["#include <string>\nstd::string s;\nint main() {}\n// ใช้ string เก็บชื่อ\n"], "lab.cpp"))
    expect((await (SUBMIT as Handler)(req(ann, { method: "POST", body: form }), ctx())).status).toBe(201)
    await processNextRun(f.db, fakeLabRunner(), new Date())
    await call(RELEASE as Handler, f.ins.email, { method: "PUT", body: { released: true } })

    const asLab = await gradebook()
    expect(asLab.lab!.quizzes.map((q) => q.id)).toEqual([labId])
    expect(asLab.project).toMatchObject({ quizzes: [], settings: { scaleTo: 15 } })
    const labScore = asLab.lab!.students.find((s) => s.userId === annId)!.category

    await mark("project")
    const asProject = await gradebook()
    expect(asProject.lab!.quizzes).toEqual([])
    expect(asProject.project!.quizzes.map((q) => q.id)).toEqual([labId])
    // The same percentage, scaled to 15 instead of 10.
    expect(asProject.project!.students.find((s) => s.userId === annId)!.category).toBeCloseTo((labScore / 10) * 15)

    // The Student's Scorebook reads the same split.
    const course = (await getCourseByKey(f.db, f.course))!
    expect((await loadLabSection(f.db, course, { userId: annId, category: "project" })).quizzes).toHaveLength(1)
    expect((await loadLabSection(f.db, course, { userId: annId })).quizzes).toHaveLength(0)
  })

  // Pack Penalties (#214): the Gradebook counts a submission's score after them.
  it("a Lab whose pack declares a penalty that holds counts half in the Gradebook", async () => {
    const json = samplePackJson()
    json.penalties = [{ id: "half", label: "ทดสอบหักครึ่ง", when: "build.ok", percent: 50 }]
    const parsed = parseLabPack(samplePackZip(undefined, json))
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors))
    const plainId = labId
    const penalisedId = (await createLab(f.db, f.course, { weekId: null, bundle: parsed, createdBy: f.ins.id })).labId
    await processNextRun(f.db, fakeLabRunner(), new Date())

    const source = "#include <string>\nstd::string s;\nint main() {}\n// ใช้ string เก็บชื่อ\n"
    for (const id of [plainId, penalisedId]) {
      labId = id
      await call(SET_WINDOWS as Handler, f.ins.email, {
        method: "PUT",
        body: { windows: [{ groupKey: "1", opensAt: ago(HOUR), dueAt: later(HOUR), closesAt: later(2 * HOUR) }] },
      })
      const form = new FormData()
      form.set("lab.cpp", new File([source], "lab.cpp"))
      expect((await (SUBMIT as Handler)(req(ann, { method: "POST", body: form }), ctx())).status).toBe(201)
      await processNextRun(f.db, fakeLabRunner(), new Date())
      await call(RELEASE as Handler, f.ins.email, { method: "PUT", body: { released: true } })
    }

    const scores = (await gradebook()).lab!.students.find((s) => s.userId === annId)!.scores
    expect(scores[plainId]).toBeGreaterThan(0)
    expect(scores[penalisedId]).toBeCloseTo(scores[plainId]! / 2)
  })

  it("Course Duplication copies the flag and the Project Category Score setting", async () => {
    await mark("project")
    const result = await duplicateCourseOffering(f.db, f.course, { year: 2568, semester: 1 }, f.ins.id)
    expect(result.ok).toBe(true)
    const target = { code: f.course.code, year: 2568, semester: 1 }
    expect((await getCourseByKey(f.db, target))?.projectCategory).toEqual({ scaleTo: 15, dropLowest: 0 })
    expect((await listLabs(f.db, target)).map((l) => l.category)).toEqual(["project"])
  })
})
