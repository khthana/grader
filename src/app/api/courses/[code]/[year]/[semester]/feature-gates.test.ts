import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { NextRequest, type NextResponse } from "next/server"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { GET as GET_SYLLABUS, PUT as PUT_SYLLABUS } from "./syllabus/route"
import { GET as OUTLINE } from "./materials/route"
import { GET as GET_MATERIAL, PUT as PUT_MATERIAL, DELETE as DELETE_MATERIAL } from "./materials/[week]/[kind]/route"
import { POST as MOVE } from "./materials/[week]/[kind]/move/route"
import { PUT as PUBLISH } from "./materials/[week]/[kind]/publish/route"
import { POST as UPLOAD } from "./materials/[week]/[kind]/attachments/route"
import { GET as DOWNLOAD, DELETE as REMOVE } from "./materials/attachments/[aid]/route"
import { courseFixture, setTestDb, sessionFor } from "@/lib/test-support/db"
import type { CourseFixture } from "@/lib/test-support/db"
import { seedStudent } from "@/lib/test-support/quiz"
import { updateCourse } from "@/lib/courses/repository"
import { assignRole, createUser } from "@/lib/users/repository"
import { featuresFromDisabled } from "@/lib/courses/features"
import { saveSyllabus } from "@/lib/syllabus/repository"
import { EMPTY_SYLLABUS } from "@/lib/syllabus/draft"
import { saveMaterial, setMaterialPublished } from "@/lib/materials/repository"
import { setTestAttachmentStore } from "@/lib/materials/attachments/store"

type Handler = (req: NextRequest, ctx: { params: Promise<never> }) => Promise<NextResponse>
// name, handler, HTTP method, route params beyond the course
type RouteCase = [string, Handler, "GET" | "PUT" | "POST" | "DELETE", Record<string, string>]

// Syllabus / Teaching Materials switched off → absent for everyone (#125):
// every one of their routes 404s, before any role check; switching back on
// finds the Syllabus, the Materials and their Attachments as they were.
describe("syllabus + materials API with their Course Feature off (#125)", () => {
  let f: CourseFixture
  let dir: string
  let student: { email: string }
  let aid: number
  const adminEmail = "admin@kmitl.ac.th"

  function req(method: string, email: string, body?: BodyInit) {
    const r = new NextRequest("http://localhost/api/x", { method, body })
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
  async function switchOff(disabled: string[]) {
    await updateCourse(f.db, f.course, {
      nameTh: f.course.nameTh,
      nameEn: f.course.nameEn,
      program: f.course.program,
      features: featuresFromDisabled(disabled),
    })
  }

  beforeEach(async () => {
    f = await courseFixture()
    setTestDb(f.db)
    dir = await mkdtemp(path.join(tmpdir(), "feature-gates-"))
    setTestAttachmentStore(dir)
    student = await seedStudent(f.db, f.course, "1")
    const admin = await createUser(f.db, { email: adminEmail, name: "Admin" })
    await assignRole(f.db, admin.id, "Admin")
    await saveSyllabus(
      f.db,
      f.course,
      { ...EMPTY_SYLLABUS, description: "วิชานี้", plan: [{ weekNo: 3, topic: "Array", detail: "" }] },
      f.ins.id
    )
    await saveMaterial(f.db, f.course, { weekNo: 3, kind: "slides" }, "# Array", f.ins.id)
    await setMaterialPublished(f.db, f.course, { weekNo: 3, kind: "slides" }, true)
    const form = new FormData()
    form.set("file", new File(["%PDF-1"], "slides.pdf"))
    const res = await UPLOAD(req("POST", f.ins.email, form), ctx({ week: "3", kind: "slides" }))
    aid = (await res.json()).attachment.id
  })
  afterEach(async () => {
    setTestDb(null)
    setTestAttachmentStore(null)
    await rm(dir, { recursive: true, force: true })
  })

  const slot = { week: "3", kind: "slides" }
  const syllabusRoutes = (): RouteCase[] => [
    ["GET syllabus", GET_SYLLABUS, "GET", {}],
    ["PUT syllabus", PUT_SYLLABUS, "PUT", {}],
  ]
  const materialsRoutes = (): RouteCase[] => [
    ["GET outline", OUTLINE, "GET", {}],
    ["GET Material", GET_MATERIAL, "GET", slot],
    ["PUT Material", PUT_MATERIAL, "PUT", slot],
    ["DELETE Material", DELETE_MATERIAL, "DELETE", slot],
    ["POST move", MOVE, "POST", slot],
    ["PUT publish", PUBLISH, "PUT", slot],
    ["POST Attachment", UPLOAD, "POST", slot],
    ["GET Attachment", DOWNLOAD, "GET", { aid: String(aid) }],
    ["DELETE Attachment", REMOVE, "DELETE", { aid: String(aid) }],
  ]

  // Every body is "{}" — the gate answers before any route parses it.
  async function expectAll404(routes: RouteCase[]) {
    for (const email of [student.email, f.ins.email, adminEmail]) {
      for (const [name, handler, method, extra] of routes) {
        const res = await handler(req(method, email, method === "GET" ? undefined : "{}"), ctx(extra))
        expect(res.status, `${name} as ${email}`).toBe(404)
      }
    }
  }

  it("Syllabus off: every syllabus route answers 404 to a Student, an Instructor and an Admin", async () => {
    await switchOff(["syllabus", "materials"])
    await expectAll404(syllabusRoutes())
  })

  it("Teaching Materials off: every materials route — Attachment download included — answers 404 to every role", async () => {
    await switchOff(["materials"])
    await expectAll404(materialsRoutes())
    // The Syllabus stays.
    expect((await GET_SYLLABUS(req("GET", student.email), ctx())).status).toBe(200)
  })

  it("switching back on finds the Syllabus, the Material and its Attachment as they were", async () => {
    await switchOff(["syllabus", "materials"])
    await switchOff([])

    const syllabus = await GET_SYLLABUS(req("GET", student.email), ctx())
    expect(syllabus.status).toBe(200)
    expect((await syllabus.json()).syllabus.description).toBe("วิชานี้")
    const outline = await OUTLINE(req("GET", student.email), ctx())
    expect(outline.status).toBe(200)
    const material = await GET_MATERIAL(req("GET", student.email), ctx(slot))
    expect((await material.json()).material.body).toBe("# Array")
    const file = await DOWNLOAD(req("GET", student.email), ctx({ aid: String(aid) }))
    expect(file.status).toBe(200)
    expect(await file.text()).toBe("%PDF-1")
  })
})
