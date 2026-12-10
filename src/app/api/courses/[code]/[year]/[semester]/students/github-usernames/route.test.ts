import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { NextRequest } from "next/server"
import { GET } from "./route"
import { courseFixture, setDisabledFeatures, setTestDb, sessionFor, type CourseFixture } from "@/lib/test-support/db"
import { createUser, assignRole } from "@/lib/users/repository"
import { createEnrollment } from "@/lib/enrollments/repository"
import { linkGitHubAccount } from "@/lib/github/links"
import { updateCourse } from "@/lib/courses/repository"

const slug = { params: Promise.resolve({ code: "C01", year: "2567", semester: "1" }) }

function download(email: string) {
  const r = new NextRequest("http://localhost/api/courses/C01/2567/1/students/github-usernames")
  r.cookies.set("session", sessionFor(email))
  return GET(r, slug)
}

async function student(f: CourseFixture, email: string, enrolled: boolean) {
  const u = await createUser(f.db, { email, name: email })
  await assignRole(f.db, u.id, "Student")
  if (enrolled) await createEnrollment(f.db, { courseCode: "C01", courseYear: 2567, courseSemester: 1, userId: u.id, studyGroup: "1" })
  return u.id
}

describe("Linked GitHub usernames download (#210)", () => {
  let f: CourseFixture

  beforeEach(async () => {
    f = await courseFixture()
    setTestDb(f.db)
    // Labs (and so GitHub) are C++ only.
    await updateCourse(f.db, f.course, { nameTh: f.course.nameTh, nameEn: f.course.nameEn, language: "cpp" })
    await linkGitHubAccount(f.db, await student(f, "s1@kmitl.ac.th", true), { id: 1, login: "zed" })
    await linkGitHubAccount(f.db, await student(f, "s2@kmitl.ac.th", true), { id: 2, login: "Alice" })
    await student(f, "s3@kmitl.ac.th", true) // enrolled, not linked
    await linkGitHubAccount(f.db, await student(f, "s4@kmitl.ac.th", false), { id: 4, login: "outsider" })
  })

  afterEach(() => setTestDb(null))

  it("gives staff a text file of the course's linked usernames, one per line, sorted", async () => {
    for (const email of [f.ins.email, f.ta.email]) {
      const res = await download(email)
      expect(res.status).toBe(200)
      expect(res.headers.get("content-type")).toContain("text/plain")
      expect(res.headers.get("content-disposition")).toContain('attachment; filename="github-usernames-C01-2567-1.txt"')
      expect(await res.text()).toBe("Alice\nzed\n")
    }
  })

  it("is not for Students", async () => {
    expect((await download("s1@kmitl.ac.th")).status).toBe(403)
  })

  it("is part of Labs — 404 when the Feature is off", async () => {
    await setDisabledFeatures(f.db, f.course, ["lab"])
    expect((await download(f.ins.email)).status).toBe(404)
  })
})
