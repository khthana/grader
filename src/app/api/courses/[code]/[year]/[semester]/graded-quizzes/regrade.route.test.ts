import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { NextRequest, type NextResponse } from "next/server"
import { PUT as REIMPORT } from "./[gid]/route"
import { PUT as SCORE } from "./[gid]/attempts/[aid]/scores/[qid]/route"
import { GET as RESULT } from "./[gid]/results/[userId]/route"
import { GET as STUDENT } from "./[gid]/students/[userId]/route"
import { GET as GET_ATTEMPT } from "./[gid]/attempt/route"
import { PUT as RELEASE } from "./[gid]/release/route"
import { courseFixture, setTestDb, sessionFor } from "@/lib/test-support/db"
import type { CourseFixture } from "@/lib/test-support/db"
import { seedStudent } from "@/lib/test-support/quiz"
import { fakeVerifierFor, seedAttempt, seedGradedQuiz, setSittingWindow } from "@/lib/test-support/graded-quiz"
import { saveAttemptAnswers } from "@/lib/graded-quizzes/attempt-repository"
import { listAttemptScores, listScoreHistory, settleQuiz } from "@/lib/graded-quizzes/grading-repository"
import { parseGradedQuizImport } from "@/lib/graded-quizzes/import"
import { setTestVerifier } from "@/lib/graded-quizzes/verifier"
import { getGradedQuizForCourse } from "@/lib/graded-quizzes/repository"
import { updateCourse } from "@/lib/courses/repository"
import { listLogs } from "@/lib/logs"
import w03 from "@/lib/graded-quizzes/fixtures/w03-quiz.json"

type Handler = (req: NextRequest, ctx: { params: Promise<never> }) => Promise<NextResponse>
type Student = { id: number; email: string }
type RawQuestion = Record<string, unknown> & { id: string }
type RawFile = { sections: { questions: RawQuestion[] }[] } & Record<string, unknown>

/** A copy of the W03 file with question `id` changed. */
function fileWith(id: string, change: (q: RawQuestion) => RawQuestion): RawFile {
  const file = structuredClone(w03) as unknown as RawFile
  for (const s of file.sections) s.questions = s.questions.map((q) => (q.id === id ? change(q) : q))
  return file
}
/** B2's key moved from A to B — a grading change. */
const b2KeyIsB = () =>
  fileWith("B2", (q) => ({ ...q, choices: (q.choices as { letter: string }[]).map((c) => ({ ...c, correct: c.letter === "B" })) }))

describe("Graded Quiz score override, re-import with a new Version and regrade (#144)", () => {
  let f: CourseFixture
  let quizId: number
  let s1: Student
  let s2: Student
  let a1: number
  let a2: number

  async function call(handler: Handler, method: string, email: string, body?: unknown, extra: Record<string, string> = {}) {
    const r = new NextRequest("http://localhost/api/x", { method, body: body === undefined ? undefined : JSON.stringify(body) })
    r.cookies.set("session", sessionFor(email))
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
  const reimport = (data: unknown, email = f.ins.email) => call(REIMPORT as Handler, "PUT", email, { data })
  const score = (aid: number, qid: string, body: unknown, email = f.ins.email) =>
    call(SCORE as Handler, "PUT", email, body, { aid: String(aid), qid })
  const pointsOf = async (aid: number) =>
    Object.fromEntries((await listAttemptScores(f.db, aid)).map((s) => [s.questionId, s.points]))
  const logs = async (action: string) =>
    (await listLogs(f.db, { page: 1, pageSize: 50 })).logs.filter((l) => l.action === action).map((l) => l.detail ?? "")

  /** A submitted (timed-out) attempt with these answers, graded. */
  async function graded(s: Student, answers: Record<string, unknown>) {
    const a = await seedAttempt(f.db, f.course, quizId, s.id, { startedMinAgo: 1, deadlineInMs: 600_000 })
    await saveAttemptAnswers(f.db, a.id, answers as never)
    await f.db.query(`UPDATE graded_attempts SET deadline_at = $2 WHERE id = $1`, [a.id, new Date(Date.now() - 60_000)])
    await settleQuiz(f.db, quizId, new Date())
    return a.id
  }

  beforeEach(async () => {
    f = await courseFixture()
    setTestDb(f.db)
    await updateCourse(f.db, f.course, { nameTh: f.course.nameTh, nameEn: f.course.nameEn, language: "cpp" })
    quizId = await seedGradedQuiz(f.db, f.course, f.ins.id)
    s1 = await seedStudent(f.db, f.course, "1")
    s2 = await seedStudent(f.db, f.course, "1")
    a1 = await graded(s1, { B1a: "B", B2: "B" }) // B2 wrong under Version 1 (key A)
    a2 = await graded(s2, { B1a: "B", B2: "A" }) // B2 right under Version 1
  })
  afterEach(() => {
    setTestDb(null)
    setTestVerifier(null)
  })

  describe("override an automatic score", () => {
    it("a manager gives other points with a reason; it counts everywhere and is logged", async () => {
      expect((await pointsOf(a1)).B2).toBe(0)
      const res = await score(a1, "B2", { points: 1, reason: "ตอบ B ก็ถูกตามที่สอนในคาบ" })
      expect(res.status).toBe(200)
      expect(res.body.score).toMatchObject({ points: 1, auto: 0, override: { points: 1, reason: "ตอบ B ก็ถูกตามที่สอนในคาบ" } })
      expect((await pointsOf(a1)).B2).toBe(1)

      const staffView = await call(RESULT as Handler, "GET", f.ins.email, undefined, { userId: String(s1.id) })
      const b2 = staffView.body.result.sections.flatMap((s: { questions: unknown[] }) => s.questions).find((q: { id: string }) => q.id === "B2")
      expect(b2).toMatchObject({ earned: 1, overridden: true, staffScore: { auto: 0, override: { points: 1 } } })

      expect(await logs("graded-quiz.score")).toEqual([expect.stringMatching(/^แก้คะแนน B2 \(attempt \d+\): 0 → 1\/1 เหตุผล: ตอบ B/)])
    })

    it("a Student sees that it was adjusted, never the reason", async () => {
      await score(a1, "B2", { points: 1, reason: "ลับ" })
      await setSittingWindow(f.db, quizId, "1", "closed")
      await call(RELEASE as Handler, "PUT", f.ins.email, { released: true })
      const mine = await call(GET_ATTEMPT as Handler, "GET", s1.email)
      const b2 = mine.body.result.sections.flatMap((s: { questions: unknown[] }) => s.questions).find((q: { id: string }) => q.id === "B2")
      expect(b2).toMatchObject({ earned: 1, overridden: true })
      expect(b2.staffScore).toBeUndefined()
      expect(JSON.stringify(mine.body)).not.toContain("ลับ")
    })

    it("points: null clears it; a reason is required; a TA can't (403) but still reviews short answers", async () => {
      expect((await score(a1, "B2", { points: 1 })).status).toBe(400)
      expect((await score(a1, "B2", { points: 2, reason: "x" })).status).toBe(400)
      expect((await score(a1, "B2", { points: 1, reason: "x" }, f.ta.email)).status).toBe(403)
      await score(a1, "B2", { points: 1, reason: "x" })
      const cleared = await score(a1, "B2", { points: null })
      expect(cleared.status).toBe(200)
      expect(cleared.body.score).toMatchObject({ points: 0, override: null })
      expect((await logs("graded-quiz.score"))[0]).toMatch(/^ล้างคะแนนที่แก้ B2/)
    })

    it("a running attempt can't be overridden (409)", async () => {
      const s3 = await seedStudent(f.db, f.course, "1")
      const a = await seedAttempt(f.db, f.course, quizId, s3.id, { startedMinAgo: 1, deadlineInMs: 600_000 })
      expect((await score(a.id, "B2", { points: 1, reason: "x" })).status).toBe(409)
    })
  })

  describe("re-import once locked", () => {
    it("a grading change: a new Version, only the affected question regraded, the old score in history, overrides kept, both logged", async () => {
      await score(a2, "B2", { points: 1, reason: "ให้ตามเดิม" }) // s2's override must survive
      const res = await reimport(b2KeyIsB())
      expect(res.status).toBe(200)
      expect(res.body.gradedQuiz.versionNo).toBe(2)
      expect(res.body.regrade).toMatchObject({ attempts: 2 })
      expect(res.body.regrade.changes).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ attemptId: a1, questionId: "B2", from: 0, to: 1 }),
          expect.objectContaining({ attemptId: a2, questionId: "B2", from: 1, to: 0 }),
        ])
      )
      expect(res.body.regrade.changes).toHaveLength(2)

      expect(await pointsOf(a1)).toMatchObject({ B1a: 1, B2: 1 })
      const s2Scores = await listAttemptScores(f.db, a2)
      expect(s2Scores.find((s) => s.questionId === "B2")).toMatchObject({ auto: 0, points: 1, override: { reason: "ให้ตามเดิม" } })

      expect(await listScoreHistory(f.db, a1)).toEqual([expect.objectContaining({ questionId: "B2", versionNo: 1, points: 0 })])
      expect(await listScoreHistory(f.db, a2)).toEqual([expect.objectContaining({ questionId: "B2", versionNo: 1, points: 1 })])
      const record = await call(STUDENT as Handler, "GET", f.ta.email, undefined, { userId: String(s1.id) })
      expect(record.body.attempts[0].history).toEqual([expect.objectContaining({ questionId: "B2", cause: "regrade", versionNo: 1, points: 0, max: 1, review: null, override: null })])

      const quiz = await getGradedQuizForCourse(f.db, f.course, quizId)
      const { rows } = await f.db.query<{ version_id: number }>(`SELECT DISTINCT version_id FROM graded_attempt_scores`)
      expect(rows.map((r) => r.version_id)).toEqual([quiz!.versionId])

      const updates = await logs("graded-quiz.update")
      expect(updates).toEqual(
        expect.arrayContaining(["version 2", expect.stringMatching(/^regrade version 2: 2 attempt, เปลี่ยน 2 คะแนน \(B2 attempt/)])
      )
    })

    it("a short answer's rubric review survives a regrade", async () => {
      const s3 = await seedStudent(f.db, f.course, "1")
      const a3 = await graded(s3, { C3: "เพราะ const" })
      const reviewed = await score(a3, "C3", { rubricIds: ["r1"] }, f.ta.email)
      expect(reviewed.status).toBe(200)
      expect((await reimport(b2KeyIsB())).status).toBe(200)
      expect((await listAttemptScores(f.db, a3)).find((s) => s.questionId === "C3")).toMatchObject({
        points: 0.5,
        review: { rubricIds: ["r1"] },
      })
    })

    it("a regrade that lowers a question's points never leaves an override above them", async () => {
      await score(a1, "B2", { points: 1, reason: "ให้เต็ม" })
      const res = await reimport(fileWith("B2", (q) => ({ ...q, points: 0.5 })))
      expect(res.status).toBe(200)
      expect((await listAttemptScores(f.db, a1)).find((s) => s.questionId === "B2")).toMatchObject({ points: 0.5, max: 0.5 })
    })

    it("an attempt still running when the new Version is saved is graded on it", async () => {
      const s3 = await seedStudent(f.db, f.course, "1")
      const a = await seedAttempt(f.db, f.course, quizId, s3.id, { startedMinAgo: 1, deadlineInMs: 600_000 })
      await saveAttemptAnswers(f.db, a.id, { B2: "B" })
      expect((await reimport(b2KeyIsB())).status).toBe(200)
      await f.db.query(`UPDATE graded_attempts SET deadline_at = $2 WHERE id = $1`, [a.id, new Date(Date.now() - 60_000)])
      await settleQuiz(f.db, quizId, new Date())
      expect((await pointsOf(a.id)).B2).toBe(1)
    })

    it("a shape change is refused (409) with each question it changes; nothing is saved", async () => {
      const res = await reimport(fileWith("B1a", (q) => ({ ...q, prompt: `${q.prompt} (แก้)` })))
      expect(res.status).toBe(409)
      expect(res.body.errors).toEqual([expect.objectContaining({ path: "B1a", message: expect.stringContaining("ข้อความคำถาม") })])
      expect((await getGradedQuizForCourse(f.db, f.course, quizId))!.versionNo).toBe(1)
    })

    it("a change to `expected` must pass the Verifier again — 422 and nothing saved when it fails", async () => {
      const file = fileWith("A1", (q) => ({
        ...q,
        variants: (q.variants as { expected: string }[]).map((v) => ({ ...v, expected: `${v.expected}extra\n` })),
      }))
      const parsed = parseGradedQuizImport(file, { language: "cpp" })
      if (!parsed.ok) throw new Error("bad file")

      setTestVerifier(fakeVerifierFor(parsed.quiz, { ok: false }))
      const refused = await reimport(file)
      expect(refused.status).toBe(422)
      expect(refused.body.verification.status).toBe("failed")
      expect((await getGradedQuizForCourse(f.db, f.course, quizId))!.versionNo).toBe(1)

      setTestVerifier(fakeVerifierFor(parsed.quiz))
      const saved = await reimport(file)
      expect(saved.status).toBe(200)
      expect(saved.body.gradedQuiz).toMatchObject({ versionNo: 2, verifyStatus: "passed" })
    })

    it("a grading change that doesn't touch a program keeps the Version's report — no Verifier call", async () => {
      const never = () => Promise.reject(new Error("must not be called"))
      setTestVerifier({ verify: never, identity: never })
      const res = await reimport(b2KeyIsB())
      expect(res.status).toBe(200)
      expect(res.body.gradedQuiz.verifyStatus).toBe("passed")
    })

    it("a voided attempt still locks the quiz", async () => {
      await f.db.query(`UPDATE graded_attempts SET voided_at = now(), void_reason = 'x'`)
      expect((await reimport(fileWith("B1a", (q) => ({ ...q, prompt: "ใหม่" })))).status).toBe(409)
    })
  })

  it("before anyone starts, a re-import may change anything", async () => {
    await f.db.query(`DELETE FROM graded_attempts`)
    const res = await reimport(fileWith("B1a", (q) => ({ ...q, prompt: "ใหม่" })))
    expect(res.status).toBe(200)
    expect(res.body.regrade).toBeNull()
  })
})
