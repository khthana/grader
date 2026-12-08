import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { NextRequest } from "next/server"
import { DELETE } from "./route"
import { GET as ROSTER } from "../../route"
import { courseFixture, setDisabledFeatures, setTestDb, sessionFor, type CourseFixture } from "@/lib/test-support/db"
import { createUser, assignRole } from "@/lib/users/repository"
import { createEnrollment } from "@/lib/enrollments/repository"
import { getGitHubLink, linkGitHubAccount } from "@/lib/github/links"
import { updateCourse } from "@/lib/courses/repository"
import { listLogs } from "@/lib/logs"

const params = (userId: number | string) => ({ params: Promise.resolve({ code: "C01", year: "2567", semester: "1", userId: String(userId) }) })
const slug = { params: Promise.resolve({ code: "C01", year: "2567", semester: "1" }) }

function req(method: string, url: string, email: string) {
  const r = new NextRequest(url, { method })
  r.cookies.set("session", sessionFor(email))
  return r
}

describe("GitHub Link on the course roster (#209)", () => {
  let f: CourseFixture
  let student: number

  beforeEach(async () => {
    f = await courseFixture()
    setTestDb(f.db)
    // Labs (and so GitHub) are C++ only.
    await updateCourse(f.db, f.course, { nameTh: f.course.nameTh, nameEn: f.course.nameEn, language: "cpp" })
    const u = await createUser(f.db, { email: "s@kmitl.ac.th", name: "S", idCode: "66010001" })
    await assignRole(f.db, u.id, "Student")
    await createEnrollment(f.db, { courseCode: "C01", courseYear: 2567, courseSemester: 1, userId: u.id, studyGroup: "1" })
    student = u.id
    await linkGitHubAccount(f.db, student, { id: 42, login: "alice" })
  })

  afterEach(() => setTestDb(null))

  const unlink = (email: string, userId: number | string = student) =>
    DELETE(req("DELETE", `http://localhost/api/courses/C01/2567/1/students/${userId}/github`, email), params(userId))

  it("the roster shows each Student's GitHub username, or none", async () => {
    const other = await createUser(f.db, { email: "t@kmitl.ac.th", name: "T", idCode: "66010002" })
    await createEnrollment(f.db, { courseCode: "C01", courseYear: 2567, courseSemester: 1, userId: other.id, studyGroup: "1" })
    const res = await ROSTER(req("GET", "http://localhost/api/courses/C01/2567/1/students?pageSize=50", "ta@kmitl.ac.th"), slug)
    const body = await res.json()
    const byId = new Map(body.enrollments.map((e: { userId: number; github: unknown }) => [e.userId, e.github]))
    expect(byId.get(student)).toEqual({ login: "alice" })
    expect(byId.get(other.id)).toBeNull()
  })

  it("a manager removes a Student's link, logged", async () => {
    const res = await unlink("ins@kmitl.ac.th")
    expect(res.status).toBe(200)
    expect(await getGitHubLink(f.db, student)).toBeNull()
    const { logs } = await listLogs(f.db, { action: "github.unlink", page: 1, pageSize: 1 })
    expect(logs[0]).toMatchObject({ actorId: f.ins.id, targetId: student, detail: "@alice (42)" })
  })

  it("a TA cannot remove a link", async () => {
    expect((await unlink("ta@kmitl.ac.th")).status).toBe(403)
    expect(await getGitHubLink(f.db, student)).not.toBeNull()
  })

  it("only a Student of this course, and only one that is linked", async () => {
    const stranger = await createUser(f.db, { email: "x@kmitl.ac.th", name: "X" })
    await linkGitHubAccount(f.db, stranger.id, { id: 9, login: "x" })
    expect((await unlink("ins@kmitl.ac.th", stranger.id)).status).toBe(404)
    expect(await getGitHubLink(f.db, stranger.id)).not.toBeNull()
    expect((await unlink("ins@kmitl.ac.th", "abc")).status).toBe(404)
    await unlink("ins@kmitl.ac.th")
    expect((await unlink("ins@kmitl.ac.th")).status).toBe(404)
  })

  it("is part of Labs: switched off, it 404s", async () => {
    await setDisabledFeatures(f.db, f.course, ["lab"])
    expect((await unlink("ins@kmitl.ac.th")).status).toBe(404)
  })
})
