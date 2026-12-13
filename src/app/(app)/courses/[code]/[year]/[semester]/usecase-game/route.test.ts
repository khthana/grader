import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { NextRequest } from "next/server"
import { GET } from "./route"
import { courseFixture, setTestDb, sessionFor, setDisabledFeatures } from "@/lib/test-support/db"
import type { CourseFixture } from "@/lib/test-support/db"
import { seedStudent } from "@/lib/test-support/quiz"
import { createUser, assignRole } from "@/lib/users/repository"
import { verifySessionToken } from "@/lib/auth"
import { verifyGameToken } from "@/lib/usecase-game/token"

// The worksheet's "เล่นเกม Use Case" link (#12): opens the game with a token for
// the signed-in member of this course.
describe("GET /courses/[code]/[year]/[semester]/usecase-game", () => {
  let f: CourseFixture
  let student: { id: number; email: string }

  function open(email: string | null) {
    const r = new NextRequest("http://localhost/courses/x/usecase-game")
    if (email) r.cookies.set("session", sessionFor(email))
    const { code, year, semester } = f.course
    return GET(r, { params: Promise.resolve({ code, year: String(year), semester: String(semester) }) })
  }
  const tokenIn = (res: Response) => new URL(res.headers.get("location")!, "http://localhost").searchParams.get("t")!

  beforeEach(async () => {
    f = await courseFixture()
    setTestDb(f.db)
    student = await seedStudent(f.db, f.course, "1")
  })
  afterEach(() => setTestDb(null))

  it("sends a Student of the course to the game with a token for them and this course", async () => {
    const res = await open(student.email)
    expect(res.status).toBe(303)
    const location = new URL(res.headers.get("location")!, "http://localhost")
    expect(location.pathname).toBe("/usecase-game/")
    // Relative, so the browser stays on the host it asked — behind Caddy the
    // app's own request.url can name its internal address instead.
    expect(res.headers.get("location")).toMatch(/^\/usecase-game\/\?t=/)
    expect(verifyGameToken(tokenIn(res))).toEqual({
      email: student.email,
      course: { code: f.course.code, year: f.course.year, semester: f.course.semester },
    })
  })

  it("the token it hands out is not a session", async () => {
    expect(verifySessionToken(tokenIn(await open(student.email)))).toBeNull()
  })

  it("doesn't set or renew any cookie", async () => {
    const res = await open(student.email)
    expect(res.headers.get("set-cookie")).toBeNull()
  })

  it("401s when signed out", async () => {
    expect((await open(null)).status).toBe(401)
  })

  it("403s someone not linked to the course", async () => {
    const outsider = await createUser(f.db, { email: "out@kmitl.ac.th", name: "Out" })
    await assignRole(f.db, outsider.id, "Student")
    expect((await open(outsider.email)).status).toBe(403)
  })

  it("404s when the course has the Use Case Game switched off", async () => {
    await setDisabledFeatures(f.db, f.course, ["usecase-game"])
    expect((await open(student.email)).status).toBe(404)
  })
})
