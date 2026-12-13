import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { NextRequest } from "next/server"
import { POST } from "./route"
import { courseFixture, setTestDb, sessionFor, setDisabledFeatures } from "@/lib/test-support/db"
import type { CourseFixture } from "@/lib/test-support/db"
import { seedStudent } from "@/lib/test-support/quiz"
import { createCourse } from "@/lib/courses/repository"
import { setUserActive } from "@/lib/users/repository"
import { createGameToken } from "@/lib/usecase-game/token"
import { listGameChecks } from "@/lib/usecase-game/repository"

// Every check a Student makes in the Use Case Game (#12) arrives here with the
// game token — never with the session — and is stored once.
describe("POST /api/usecase-game/results", () => {
  let f: CourseFixture
  let student: { id: number; email: string }

  const record = (over: Record<string, unknown> = {}) => ({
    scenario: "clinic",
    level: 1,
    runNo: 1,
    checkNo: 1,
    checkedAt: "2026-06-14T09:30:00.000Z",
    passed: false,
    mistakes: [{ spot: "piece:btn", kind: "extra", label: "กดปุ่มยืนยันการจอง" }],
    revealsUsed: 0,
    ...over,
  })
  const tokenFor = (email: string, course = f.course) => createGameToken({ email, course })
  function post(body: unknown, auth: { token?: string; session?: string } = {}) {
    const r = new NextRequest("http://localhost/api/usecase-game/results", {
      method: "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
      headers: auth.token ? { authorization: `Bearer ${auth.token}` } : {},
    })
    if (auth.session) r.cookies.set("session", auth.session)
    return POST(r)
  }
  const rows = () => listGameChecks(f.db, f.course)

  beforeEach(async () => {
    f = await courseFixture()
    setTestDb(f.db)
    student = await seedStudent(f.db, f.course, "1")
  })
  afterEach(() => setTestDb(null))

  it("stores a check for the token's Student in the token's course", async () => {
    const res = await post(record(), { token: tokenFor(student.email) })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ stored: true })
    expect(await rows()).toEqual([
      expect.objectContaining({
        userId: student.id,
        scenario: "clinic",
        level: 1,
        runNo: 1,
        checkNo: 1,
        passed: false,
        mistakes: [{ spot: "piece:btn", kind: "extra", label: "กดปุ่มยืนยันการจอง" }],
        revealsUsed: 0,
      }),
    ])
  })

  it("stores every check; a passing one has passed: true", async () => {
    await post(record(), { token: tokenFor(student.email) })
    await post(record({ checkNo: 2, passed: true, mistakes: [] }), { token: tokenFor(student.email) })
    expect((await rows()).map((r) => [r.checkNo, r.passed])).toEqual([
      [1, false],
      [2, true],
    ])
  })

  it("the same check sent twice is stored once", async () => {
    const t = tokenFor(student.email)
    await post(record(), { token: t })
    const again = await post(record(), { token: t })
    expect(again.status).toBe(200)
    expect(await again.json()).toEqual({ stored: false })
    expect(await rows()).toHaveLength(1)
  })

  it("a queued check sent again with a newer token is still stored once (#13)", async () => {
    const issuedYesterday = createGameToken({ email: student.email, course: f.course }, Date.now() - 20 * 3_600_000)
    const old = createGameToken({ email: student.email, course: f.course }, Date.now() - 3 * 3_600_000)
    expect((await post(record(), { token: old })).status).toBe(200)
    // The first token has expired: the game kept the check in its queue.
    expect((await post(record({ checkNo: 2 }), { token: issuedYesterday })).status).toBe(401)
    // Reopened from the course with a new token: the whole queue goes, the first check again too.
    const fresh = tokenFor(student.email)
    const again = await post(record(), { token: fresh })
    const queued = await post(record({ checkNo: 2 }), { token: fresh })
    expect(await again.json()).toEqual({ stored: false })
    expect(await queued.json()).toEqual({ stored: true })
    expect((await rows()).map((r) => r.checkNo)).toEqual([1, 2])
  })

  it("accepts a check made before the token was issued (sent again later from the queue)", async () => {
    const res = await post(record({ checkedAt: "2020-01-01T00:00:00.000Z" }), { token: tokenFor(student.email) })
    expect(res.status).toBe(200)
  })

  it("a session cookie can't stand in for the token", async () => {
    const res = await post(record(), { session: sessionFor(student.email) })
    expect(res.status).toBe(401)
    expect(await rows()).toEqual([])
  })

  it("a session token sent as the bearer token is refused", async () => {
    const res = await post(record(), { token: sessionFor(student.email) })
    expect(res.status).toBe(401)
  })

  it("refuses an expired, forged or missing token", async () => {
    const expired = createGameToken({ email: student.email, course: f.course }, Date.now() - 9 * 3_600_000)
    const [data] = tokenFor(student.email).split(".")
    for (const token of [expired, `${data}.forged`, undefined]) {
      expect((await post(record(), { token })).status).toBe(401)
    }
    expect(await rows()).toEqual([])
  })

  it("can't send for another Student: the body never chooses who", async () => {
    const other = await seedStudent(f.db, f.course, "1")
    const res = await post({ ...record(), email: other.email }, { token: tokenFor(student.email) })
    expect(res.status).toBe(403)
    expect(await rows()).toEqual([])
  })

  it("can't send into another course: the body never chooses which", async () => {
    const res = await post(
      { ...record(), courseKey: { code: "OTHER", year: 2567, semester: 1 } },
      { token: tokenFor(student.email) }
    )
    expect(res.status).toBe(403)
  })

  it("a token for a course the Student isn't in is refused", async () => {
    const other = await createCourse(f.db, { code: "OTHER", year: 2567, semester: 1, nameTh: "ข", nameEn: "B" })
    const res = await post(record(), { token: tokenFor(student.email, other) })
    expect(res.status).toBe(403)
  })

  it("a deactivated account can't send", async () => {
    const t = tokenFor(student.email)
    await setUserActive(f.db, student.id, false)
    expect((await post(record(), { token: t })).status).toBe(403)
  })

  it("404s when the course has the Use Case Game switched off", async () => {
    await setDisabledFeatures(f.db, f.course, ["usecase-game"])
    expect((await post(record(), { token: tokenFor(student.email) })).status).toBe(404)
  })

  it("400s a check that doesn't match the contract", async () => {
    const t = tokenFor(student.email)
    for (const bad of [
      "{not json",
      record({ scenario: "" }),
      record({ level: 0 }),
      record({ runNo: 0 }),
      record({ checkNo: 1.5 }),
      record({ checkedAt: "yesterday" }),
      record({ checkedAt: new Date(Date.now() + 2 * 24 * 3_600_000).toISOString() }),
      record({ passed: "yes" }),
      record({ mistakes: [{ spot: "piece:btn", kind: "nope", label: "x" }] }),
      record({ revealsUsed: -1 }),
    ]) {
      expect((await post(bad, { token: t })).status).toBe(400)
    }
    expect(await rows()).toEqual([])
  })
})
