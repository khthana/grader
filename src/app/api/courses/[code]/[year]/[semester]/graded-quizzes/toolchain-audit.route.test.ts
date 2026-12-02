import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { NextRequest, type NextResponse } from "next/server"
import { POST as START } from "./[gid]/attempt/route"
import { GET as GET_WINDOWS, PUT as PUT_WINDOWS } from "./[gid]/windows/route"
import { GET as GET_ONE } from "./[gid]/route"
import { GET as LIVE } from "./[gid]/live/route"
import { courseFixture, setTestDb, sessionFor } from "@/lib/test-support/db"
import type { CourseFixture } from "@/lib/test-support/db"
import { seedStudent } from "@/lib/test-support/quiz"
import { ACCESS_CODE, MINUTE, PASSED, seedGradedQuiz, setSittingWindow } from "@/lib/test-support/graded-quiz"
import { getGradedQuizForCourse, setVersionVerification } from "@/lib/graded-quizzes/repository"
import { saveMakeup } from "@/lib/graded-quizzes/makeup-repository"
import { saveSittingWindows } from "@/lib/graded-quizzes/windows"
import type { VerifierToolchain } from "@/lib/graded-quizzes/verifier"
import { recordSeenIdentity } from "@/lib/runner-identity/seen"
import { listLogs } from "@/lib/logs"

type Handler = (req: NextRequest, ctx: { params: Promise<never> }) => Promise<NextResponse>
type Student = { id: number; email: string }

const VERIFIED = PASSED.toolchain!
const NEW_COMPILER: VerifierToolchain = { ...VERIFIED, compiler: "g++ (Ubuntu 14.2.0) 14.2.0" }

// #181: a Sitting scheduled before a toolchain change still opens and Students
// still start; the first start of each opening is logged, staff see a warning.
describe("a Sitting opening on a changed toolchain (#181)", () => {
  let f: CourseFixture
  let quizId: number
  let s1: Student
  let s2: Student

  async function call(handler: Handler, method: string, email: string, body?: unknown) {
    const r = new NextRequest("http://localhost/api/x", { method, body: body === undefined ? undefined : JSON.stringify(body) })
    r.cookies.set("session", sessionFor(email))
    const res = await handler(r, {
      params: Promise.resolve({
        code: f.course.code,
        year: String(f.course.year),
        semester: String(f.course.semester),
        gid: String(quizId),
      }) as Promise<never>,
    })
    return { status: res.status, body: await res.json() }
  }
  const start = (s: Student) => call(START as Handler, "POST", s.email, { code: ACCESS_CODE })
  const logs = async () =>
    (await listLogs(f.db, { page: 1, pageSize: 50 })).logs.filter(
      (l) => l.action === "graded-quiz.window" && l.actorId === null
    )
  const windowsWarning = async () => (await call(GET_WINDOWS as Handler, "GET", f.ins.email)).body.toolchainWarning

  beforeEach(async () => {
    f = await courseFixture()
    setTestDb(f.db)
    quizId = await seedGradedQuiz(f.db, f.course, f.ins.id)
    s1 = await seedStudent(f.db, f.course, "1")
    s2 = await seedStudent(f.db, f.course, "1")
    await setSittingWindow(f.db, quizId, "1", "open")
  })
  afterEach(() => setTestDb(null))

  it("the first start on a changed Version logs once; the next Student's start doesn't; the start succeeds", async () => {
    await recordSeenIdentity(f.db, NEW_COMPILER, new Date())
    expect((await start(s1)).status).toBe(201)
    expect((await start(s2)).status).toBe(201)
    const logged = await logs()
    expect(logged).toHaveLength(1)
    expect(logged[0]).toMatchObject({ actorEmail: "ระบบ", targetId: quizId })
    expect(logged[0].detail).toContain("กลุ่ม 1")
    expect(logged[0].detail).toContain("14.2.0")
    expect(logged[0].detail).toContain("13.3.0")
  })

  it("two simultaneous starts log once", async () => {
    await recordSeenIdentity(f.db, NEW_COMPILER, new Date())
    const both = await Promise.all([start(s1), start(s2)])
    expect(both.map((r) => r.status)).toEqual([201, 201])
    expect(await logs()).toHaveLength(1)
  })

  it("a new opening of the window logs again on its first start; editing the close doesn't", async () => {
    await recordSeenIdentity(f.db, NEW_COMPILER, new Date())
    await start(s1)
    const [stored] = (await f.db.query<{ opens_at: Date }>(`SELECT opens_at FROM graded_quiz_windows WHERE graded_quiz_id = $1::int`, [quizId])).rows
    // Staff move the close only: the same opening.
    await saveSittingWindows(f.db, quizId, [
      { groupKey: "1", opensAt: new Date(stored.opens_at), closesAt: new Date(Date.now() + 90 * MINUTE), accessCode: ACCESS_CODE },
    ])
    await f.db.query(`DELETE FROM graded_attempts WHERE user_id = $1::int`, [s1.id])
    await start(s1)
    expect(await logs()).toHaveLength(1)

    await setSittingWindow(f.db, quizId, "1", "open") // a new opening (another instant)
    await start(s2)
    expect(await logs()).toHaveLength(2)
  })

  it("a Make-up start logs on its own row", async () => {
    await recordSeenIdentity(f.db, NEW_COMPILER, new Date())
    await setSittingWindow(f.db, quizId, "1", "closed")
    await saveMakeup(
      f.db,
      quizId,
      s1.id,
      { opensAt: new Date(Date.now() - MINUTE), closesAt: new Date(Date.now() + 60 * MINUTE), accessCode: ACCESS_CODE, reason: "ขาดสอบ" },
      { by: f.ins.id, at: new Date() }
    )
    expect((await start(s1)).status).toBe(201)
    const logged = await logs()
    expect(logged).toHaveLength(1)
    expect(logged[0].detail).toContain(`สอบย้อนหลังของ ${s1.email}`)
  })

  it("nothing is logged when the toolchain matches or differs by image only", async () => {
    await recordSeenIdentity(f.db, { ...VERIFIED, imageDigest: "another" }, new Date())
    await start(s1)
    expect(await logs()).toHaveLength(0)
    expect(await windowsWarning()).toBeNull()
  })

  it("failed / pending still answer 403 not-verified", async () => {
    const quiz = (await getGradedQuizForCourse(f.db, f.course, quizId))!
    await setVersionVerification(f.db, quiz.versionId, { ...PASSED, status: "pending" })
    expect((await start(s1)).body).toMatchObject({ reason: "not-verified" })
  })

  it("staff see the yellow warning while such a Sitting is open — and their pages never write the log", async () => {
    expect(await windowsWarning()).toBeNull()
    await recordSeenIdentity(f.db, NEW_COMPILER, new Date())
    expect(await windowsWarning()).toContain("compiler หรือ Valgrind รุ่นอื่น")
    await call(GET_ONE as Handler, "GET", f.ins.email)
    await call(LIVE as Handler, "GET", f.ins.email)
    await call(PUT_WINDOWS as Handler, "PUT", f.ins.email, { timeLimitMin: 30 })
    expect(await logs()).toHaveLength(0)

    await setSittingWindow(f.db, quizId, "1", "closed")
    expect(await windowsWarning()).toBeNull()
  })
})
