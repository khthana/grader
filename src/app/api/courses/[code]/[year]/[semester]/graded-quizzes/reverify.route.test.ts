import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { NextRequest, type NextResponse } from "next/server"
import { GET as BANNER } from "./reverify/route"
import { POST as VERIFY } from "./[gid]/verify/route"
import { courseFixture, setTestDb, sessionFor } from "@/lib/test-support/db"
import type { CourseFixture } from "@/lib/test-support/db"
import { seedStudent } from "@/lib/test-support/quiz"
import { MINUTE, PASSED, fakeVerifierFor, seedGradedQuiz, setSittingWindow } from "@/lib/test-support/graded-quiz"
import { parseGradedQuizImport } from "@/lib/graded-quizzes/import"
import { setTestVerifier, type QuizVerifier, type VerifierToolchain } from "@/lib/graded-quizzes/verifier"
import {
  claimVerify,
  getGradedQuizForCourse,
  releaseVerify,
  setVersionVerification,
} from "@/lib/graded-quizzes/repository"
import { recordSeenIdentity } from "@/lib/runner-identity/seen"
import w03 from "@/lib/graded-quizzes/fixtures/w03-quiz.json"

type Handler = (req: NextRequest, ctx: { params: Promise<never> }) => Promise<NextResponse>

const NEW_COMPILER: VerifierToolchain = { ...PASSED.toolchain!, compiler: "g++ (Ubuntu 14.2.0) 14.2.0" }

describe("the re-verify banner and one verify at a time (#180)", () => {
  let f: CourseFixture
  let student: { id: number; email: string }
  let verifyCalls: number

  async function call(handler: Handler, method: string, email: string, extra: Record<string, string> = {}) {
    const r = new NextRequest("http://localhost/api/x", { method })
    r.cookies.set("session", sessionFor(email))
    const res = await handler(r, {
      params: Promise.resolve({
        code: f.course.code,
        year: String(f.course.year),
        semester: String(f.course.semester),
        ...extra,
      }) as Promise<never>,
    })
    return { status: res.status, body: await res.json() }
  }
  const banner = (email = f.ins.email) => call(BANNER as Handler, "GET", email)
  const verify = (gid: number) => call(VERIFY as Handler, "POST", f.ins.email, { gid: String(gid) })
  const setStartedAt = (gid: number, at: Date) =>
    f.db.query(`UPDATE graded_quiz_versions SET verify_started_at = $2 WHERE graded_quiz_id = $1::int`, [gid, at])
  /** A second quiz in the course needs its own key. */
  const seedAnother = async (key: string) => {
    const id = await seedGradedQuiz(f.db, f.course, f.ins.id)
    await f.db.query(`UPDATE graded_quizzes SET quiz_key = $2 WHERE id = $1::int`, [id, key])
    return id
  }

  beforeEach(async () => {
    f = await courseFixture()
    setTestDb(f.db)
    student = await seedStudent(f.db, f.course, "1")
    const parsed = parseGradedQuizImport(w03, { language: "cpp" })
    if (!parsed.ok) throw new Error("W3 fixture does not parse")
    const answers = fakeVerifierFor(parsed.quiz)
    verifyCalls = 0
    const verifier: QuizVerifier = {
      identity: async () => NEW_COMPILER,
      async verify(req) {
        verifyCalls++
        return { ...(await answers.verify(req)), toolchain: NEW_COMPILER }
      },
    }
    setTestVerifier(verifier)
  })
  afterEach(() => {
    setTestDb(null)
    setTestVerifier(null)
  })

  it("test 7 (banner): a stored compiler other than the last seen is counted; after verify passes it is gone", async () => {
    const gid = await seedGradedQuiz(f.db, f.course, f.ins.id)
    expect((await banner()).body.banner).toEqual({ changed: [], failed: [], pending: [] }) // nothing seen yet
    await recordSeenIdentity(f.db, NEW_COMPILER, new Date())
    expect((await banner()).body.banner.changed).toEqual([{ id: gid, title: expect.any(String), scheduledAt: null }])
    expect(verifyCalls).toBe(0) // the banner never calls the Verifier

    expect((await verify(gid)).status).toBe(200)
    expect((await banner()).body.banner.changed).toEqual([])
  })

  it("lists a quiz with a Sitting scheduled first, with its date", async () => {
    const a = await seedAnother("other")
    const b = await seedGradedQuiz(f.db, f.course, f.ins.id)
    await setSittingWindow(f.db, b, "1", "not-open")
    await recordSeenIdentity(f.db, NEW_COMPILER, new Date())
    const { changed } = (await banner()).body.banner
    expect(changed.map((q: { id: number }) => q.id)).toEqual([b, a])
    expect(changed[0].scheduledAt).toEqual(expect.any(String))
  })

  it("counts a failed current Version only when its quiz ever had a Sitting scheduled", async () => {
    const draft = await seedAnother("draft")
    const used = await seedGradedQuiz(f.db, f.course, f.ins.id)
    for (const id of [draft, used]) {
      const quiz = await getGradedQuizForCourse(f.db, f.course, id)
      await setVersionVerification(f.db, quiz!.versionId, { ...PASSED, status: "failed" })
    }
    expect((await banner()).body.banner.failed).toEqual([])
    const opensAt = new Date(Date.now() + 60 * MINUTE).toISOString()
    await f.db.query(
      `INSERT INTO graded_quiz_makeups (graded_quiz_id, user_id, opens_at, closes_at, access_code, reason)
       VALUES ($1, $2, $3, $4, '1234', 'x')`,
      [used, student.id, opensAt, new Date(Date.now() + 120 * MINUTE).toISOString()]
    )
    expect((await banner()).body.banner.failed).toEqual([{ id: used, title: expect.any(String), scheduledAt: opensAt }])
  })

  it("is for managers only — a TA and a Student get 403", async () => {
    expect((await banner(f.ta.email)).status).toBe(403)
    expect((await banner(student.email)).status).toBe(403)
  })

  it("verify answers 409 verifying while another holds the claim; works after 5 minutes or once it ends", async () => {
    const gid = await seedGradedQuiz(f.db, f.course, f.ins.id)
    await setStartedAt(gid, new Date(Date.now() - MINUTE))
    expect((await verify(gid)).body).toMatchObject({ reason: "verifying" })
    expect(verifyCalls).toBe(0)

    await setStartedAt(gid, new Date(Date.now() - 6 * MINUTE))
    expect((await verify(gid)).status).toBe(200)
    expect((await verify(gid)).status).toBe(200) // the claim was cleared when it ended
  })

  it("a verify that ran past its claim doesn't clear the one that took over", async () => {
    const gid = await seedGradedQuiz(f.db, f.course, f.ins.id)
    const quiz = (await getGradedQuizForCourse(f.db, f.course, gid))!
    const first = new Date(Date.now() - 6 * MINUTE)
    expect(await claimVerify(f.db, quiz.versionId, first)).toBe(true)
    const second = new Date()
    expect(await claimVerify(f.db, quiz.versionId, second)).toBe(true) // the first one's claim expired
    await releaseVerify(f.db, quiz.versionId, first) // the first one ends late
    expect(await claimVerify(f.db, quiz.versionId, new Date())).toBe(false) // the second still holds it
    await releaseVerify(f.db, quiz.versionId, second)
    expect(await claimVerify(f.db, quiz.versionId, new Date())).toBe(true)
  })

  it("the claim is cleared even when the verify throws", async () => {
    const gid = await seedGradedQuiz(f.db, f.course, f.ins.id)
    setTestVerifier({
      identity: async () => NEW_COMPILER,
      verify: async () => {
        throw new Error("boom")
      },
    })
    // verifyContent turns an unknown failure into a report or rethrows — either way the claim must go.
    await verify(gid).catch(() => null)
    const { rows } = await f.db.query(`SELECT verify_started_at FROM graded_quiz_versions WHERE graded_quiz_id = $1::int`, [gid])
    expect(rows[0].verify_started_at).toBeNull()
  })
})
