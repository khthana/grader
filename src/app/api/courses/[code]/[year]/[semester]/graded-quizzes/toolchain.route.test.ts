import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { NextRequest, type NextResponse } from "next/server"
import { GET as LIST } from "./route"
import { POST as VERIFY } from "./[gid]/verify/route"
import { PUT as PUT_WINDOWS } from "./[gid]/windows/route"
import { PUT as MAKEUP } from "./[gid]/makeups/[userId]/route"
import { courseFixture, setTestDb, sessionFor } from "@/lib/test-support/db"
import type { CourseFixture } from "@/lib/test-support/db"
import { seedStudent } from "@/lib/test-support/quiz"
import { MINUTE, PASSED, fakeVerifierFor, seedGradedQuiz, setSittingWindow } from "@/lib/test-support/graded-quiz"
import { fakeLabRunner } from "@/lib/test-support/lab"
import { parseGradedQuizImport } from "@/lib/graded-quizzes/import"
import {
  setTestVerifier,
  VerifierUnavailableError,
  type QuizVerifier,
  type VerifierToolchain,
} from "@/lib/graded-quizzes/verifier"
import { getSeenIdentity, recordSeenIdentity } from "@/lib/runner-identity/seen"
import { queueRechecksFor } from "@/lib/labs/recheck"
import w03 from "@/lib/graded-quizzes/fixtures/w03-quiz.json"

type Handler = (req: NextRequest, ctx: { params: Promise<never> }) => Promise<NextResponse>

const VERIFIED = PASSED.toolchain!
const NEW_COMPILER: VerifierToolchain = { ...VERIFIED, compiler: "g++ (Ubuntu 14.2.0) 14.2.0" }
const NEW_IMAGE: VerifierToolchain = { ...VERIFIED, imageDigest: "another image" }

// Change doc §2.2, tests 7–10: a Sitting opens only on a Version verified on the
// Verifier's compiler and Valgrind; the Verifier down falls back on the Last Seen
// Runner Identity.
describe("Graded Quiz Sittings and the Verifier's toolchain (#179)", () => {
  let f: CourseFixture
  let quizId: number
  let student: { id: number; email: string }
  /** What the fake Verifier runs now; null = it doesn't answer. */
  let live: VerifierToolchain | null

  async function call(handler: Handler, method: string, body?: unknown, extra: Record<string, string> = {}) {
    const r = new NextRequest("http://localhost/api/x", {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    r.cookies.set("session", sessionFor(f.ins.email))
    const res = await handler(r, {
      params: Promise.resolve({
        code: f.course.code,
        year: String(f.course.year),
        semester: String(f.course.semester),
        gid: String(quizId),
        ...extra,
      }) as Promise<never>,
    })
    return { status: res.status, body: await res.json() }
  }
  const open = () => call(PUT_WINDOWS as Handler, "PUT", { windows: [{ groupKey: "1", opensAt: "now" }] })
  const makeup = () =>
    call(MAKEUP as Handler, "PUT", { opensAt: "now", closesAt: new Date(Date.now() + 60 * MINUTE).toISOString(), reason: "ขาดสอบ" }, {
      userId: String(student.id),
    })
  const listedState = async () => (await call(LIST as Handler, "GET")).body.gradedQuizzes[0].toolchainState

  beforeEach(async () => {
    f = await courseFixture()
    setTestDb(f.db)
    quizId = await seedGradedQuiz(f.db, f.course, f.ins.id)
    student = await seedStudent(f.db, f.course, "1")
    const parsed = parseGradedQuizImport(w03, { language: "cpp" })
    if (!parsed.ok) throw new Error("W3 fixture does not parse")
    const answers = fakeVerifierFor(parsed.quiz)
    live = VERIFIED
    const verifier: QuizVerifier = {
      async identity() {
        if (!live) throw new VerifierUnavailableError("ECONNREFUSED")
        return live
      },
      async verify(req) {
        if (!live) throw new VerifierUnavailableError("ECONNREFUSED")
        return { ...(await answers.verify(req)), toolchain: live }
      },
    }
    setTestVerifier(verifier)
  })
  afterEach(() => {
    setTestDb(null)
    setTestVerifier(null)
  })

  it("the same toolchain opens with nothing to say, and is remembered as seen", async () => {
    const res = await open()
    expect(res.status).toBe(200)
    expect(res.body.warning).toBeUndefined()
    expect((await getSeenIdentity(f.db))?.identity).toEqual(VERIFIED)
  })

  it("test 7: another compiler → 409 and the badge; verify ใหม่ passes → it opens", async () => {
    live = NEW_COMPILER
    const refused = await open()
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({ reason: "toolchain-changed", error: expect.stringContaining("ต้อง verify ใหม่") })
    expect(await listedState()).toBe("changed")

    expect((await call(VERIFY as Handler, "POST")).body.gradedQuiz.verifyStatus).toBe("passed")
    expect(await listedState()).toBeNull()
    expect((await open()).status).toBe(200)
  })

  it("another Valgrind is refused the same way", async () => {
    live = { ...VERIFIED, valgrind: "valgrind-3.24.0" }
    expect((await open()).body.reason).toBe("toolchain-changed")
  })

  it("test 8: another image only → opens with a warning, and the list says so", async () => {
    live = NEW_IMAGE
    const res = await open()
    expect(res.status).toBe(200)
    expect(res.body.warning).toContain("image")
    expect(await listedState()).toBe("digest-only")
  })

  it("test 9: the Verifier down, the last seen identity matches → opens, saying when it was seen", async () => {
    await recordSeenIdentity(f.db, VERIFIED, new Date(Date.now() - 10 * MINUTE))
    live = null
    const res = await open()
    expect(res.status).toBe(200)
    expect(res.body.warning).toContain("ใช้ข้อมูลล่าสุดเมื่อ")
  })

  it("test 10: the Verifier down, the last seen compiler differs → 409", async () => {
    await recordSeenIdentity(f.db, NEW_COMPILER, new Date(Date.now() - 10 * MINUTE))
    live = null
    expect((await open()).body).toMatchObject({ reason: "toolchain-changed" })
  })

  it("the Verifier down and never seen → opens with a warning", async () => {
    live = null
    const res = await open()
    expect(res.status).toBe(200)
    expect(res.body.warning).toBe("ตรวจรุ่นเครื่องมือไม่ได้ (ติดต่อ Verifier ไม่ได้)")
  })

  it("closing a window or setting the time never asks", async () => {
    await setSittingWindow(f.db, quizId, "1", "open")
    live = NEW_COMPILER
    expect((await call(PUT_WINDOWS as Handler, "PUT", { windows: [{ groupKey: "1", closesAt: "now" }] })).status).toBe(200)
    expect((await call(PUT_WINDOWS as Handler, "PUT", { timeLimitMin: 30 })).status).toBe(200)
  })

  it("a Make-up follows the same rule", async () => {
    live = NEW_COMPILER
    expect((await makeup()).body).toMatchObject({ reason: "toolchain-changed" })
    live = NEW_IMAGE
    const res = await makeup()
    expect(res.status).toBe(200)
    expect(res.body.warning).toContain("image")
  })

  it("a verify and the lab-worker's /health both record the last seen identity", async () => {
    live = NEW_IMAGE
    await call(VERIFY as Handler, "POST")
    expect((await getSeenIdentity(f.db))?.identity).toEqual(NEW_IMAGE)

    await queueRechecksFor(f.db, fakeLabRunner({}, { identity: NEW_COMPILER }), new Date(Date.now() + MINUTE))
    expect((await getSeenIdentity(f.db))?.identity).toEqual(NEW_COMPILER)
  })
})
