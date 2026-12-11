import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { NextRequest } from "next/server"
import { GET } from "./route"
import { courseFixture, setDisabledFeatures, setTestDb, sessionFor } from "@/lib/test-support/db"
import type { CourseFixture } from "@/lib/test-support/db"
import { seedStudent } from "@/lib/test-support/quiz"
import { seedAttempt, seedExitTicket, seedGradedQuiz, seedMilestoneCheck } from "@/lib/test-support/graded-quiz"
import { saveAttemptAnswers } from "@/lib/graded-quizzes/attempt-repository"
import { saveShortReview } from "@/lib/graded-quizzes/grading-repository"
import { setGradedQuizReleased } from "@/lib/graded-quizzes/repository"
import { getCourseByKey, updateCourse } from "@/lib/courses/repository"
import { loadGradedQuizSection } from "@/lib/graded-quizzes/scores-loader"

// The Gradebook (#146): a section per Feature with scores — Programming
// Assignments and Graded Quizzes — each null while its Feature is off; the
// route exists while either is on.
describe("GET gradebook — sections per Feature (#146)", () => {
  let f: CourseFixture
  let s1: { id: number; email: string }
  let s2: { id: number; email: string }
  let released: number
  let unreleased: number

  async function read(email = f.ins.email) {
    const r = new NextRequest("http://localhost/api/x")
    r.cookies.set("session", sessionFor(email))
    const res = await GET(r, {
      params: Promise.resolve({ code: f.course.code, year: String(f.course.year), semester: String(f.course.semester) }) as Promise<never>,
    })
    return { status: res.status, body: res.status === 200 ? await res.json() : null }
  }

  /** A submitted attempt past its deadline — graded on the read. */
  async function sat(quizId: number, userId: number, answers: Record<string, unknown>) {
    const a = await seedAttempt(f.db, f.course, quizId, userId, { startedMinAgo: 30, deadlineInMs: 600_000 })
    await saveAttemptAnswers(f.db, a.id, answers as never)
    await f.db.query(`UPDATE graded_attempts SET deadline_at = $2 WHERE id = $1`, [a.id, new Date(Date.now() - 60_000)])
    return a
  }

  beforeEach(async () => {
    f = await courseFixture()
    setTestDb(f.db)
    await updateCourse(f.db, f.course, {
      nameTh: f.course.nameTh,
      nameEn: f.course.nameEn,
      language: "cpp",
      gradedQuizCategory: { scaleTo: 10, dropLowest: 0 },
    })
    s1 = await seedStudent(f.db, f.course, "1")
    s2 = await seedStudent(f.db, f.course, "1") // never sits
    released = await seedGradedQuiz(f.db, f.course, f.ins.id)
    // the fixture's key is unique per course — the second one needs the first renamed
    await f.db.query(`UPDATE graded_quizzes SET quiz_key = 'first' WHERE id = $1`, [released])
    unreleased = await seedGradedQuiz(f.db, f.course, f.ins.id)
    await sat(released, s1.id, { B1a: "B", B2: "C" }) // B1a right: 1 of 6
    await sat(unreleased, s1.id, { B1a: "B" })
    await setGradedQuizReleased(f.db, released, new Date())
  })
  afterEach(() => setTestDb(null))

  it("staff read both sections; only released quizzes, with the Category Score over them", async () => {
    const res = await read(f.ta.email)
    expect(res.status).toBe(200)
    expect(res.body.gradebook).toMatchObject({ problems: [], students: expect.any(Array) })
    const gq = res.body.gradedQuiz
    expect(gq.settings).toEqual({ scaleTo: 10, dropLowest: 0 })
    expect(gq.quizzes).toEqual([expect.objectContaining({ id: released, max: 6 })])
    const row = (id: number) => gq.students.find((s: { userId: number }) => s.userId === id)
    expect(row(s1.id)).toMatchObject({ scores: { [released]: 1 }, category: 1.67 })
    expect(row(s2.id)).toMatchObject({ scores: { [released]: null }, pending: { [released]: 0 }, category: 0 })
    expect(row(s1.id).pending).toEqual({ [released]: 0 }) // a blank short answer is 0, not waiting
    expect(Object.keys(row(s1.id).scores)).not.toContain(String(unreleased))
  })

  it("X2: a released Exit Ticket never reaches the Gradebook, the Scorebook or the Category Score (#195)", async () => {
    const before = (await read()).body.gradedQuiz
    const exit = await seedExitTicket(f.db, f.course, f.ins.id)
    await sat(exit, s1.id, { E1: "B", E2: "ตอบ" })
    await setGradedQuizReleased(f.db, exit, new Date())
    const after = (await read()).body.gradedQuiz
    expect(after).toEqual(before)
    const course = (await getCourseByKey(f.db, f.course))!
    const scorebook = await loadGradedQuizSection(f.db, course, new Date(), { userId: s1.id })
    expect(scorebook.quizzes.map((q) => q.id)).toEqual([released])
  })

  it("X3: a released Milestone Check never reaches the Gradebook, the Scorebook or the Category Score (#219)", async () => {
    const before = (await read()).body.gradedQuiz
    const check = await seedMilestoneCheck(f.db, f.course, f.ins.id, null)
    await sat(check, s1.id, { E1: "B", E2: "ตอบ" })
    await setGradedQuizReleased(f.db, check, new Date())
    expect((await read()).body.gradedQuiz).toEqual(before)
    const course = (await getCourseByKey(f.db, f.course))!
    const scorebook = await loadGradedQuizSection(f.db, course, new Date(), { userId: s1.id })
    expect(scorebook.quizzes.map((q) => q.id)).toEqual([released])
  })

  it("Programming off → gradebook null, the Graded Quiz section stays", async () => {
    await setDisabledFeatures(f.db, f.course, ["programming"])
    const res = await read()
    expect(res.status).toBe(200)
    expect(res.body.gradebook).toBeNull()
    expect(res.body.gradedQuiz.quizzes).toHaveLength(1)
  })

  it("Graded Quizzes off → gradedQuiz null, the Programming section stays", async () => {
    await setDisabledFeatures(f.db, f.course, ["graded-quiz"])
    const res = await read()
    expect(res.body.gradebook).not.toBeNull()
    expect(res.body.gradedQuiz).toBeNull()
  })

  it("every Feature with scores off → 404 for staff", async () => {
    await setDisabledFeatures(f.db, f.course, ["programming", "graded-quiz", "lab"])
    for (const email of [f.ins.email, f.ta.email]) expect((await read(email)).status).toBe(404)
  })

  it("a Student's Scorebook section holds only their row, released quizzes only", async () => {
    const course = (await getCourseByKey(f.db, f.course))!
    const mine = await loadGradedQuizSection(f.db, course, new Date(), { userId: s1.id })
    expect(mine.quizzes.map((q) => q.id)).toEqual([released])
    expect(mine.students).toEqual([expect.objectContaining({ userId: s1.id, scores: { [released]: 1 }, category: 1.67 })])
  })

  it("a short answer still waiting for review is counted as pending until it is reviewed (#148)", async () => {
    const a = await sat(released, s2.id, { B1a: "B", C3: "ASan ไม่ติดตามค่า" })
    const row = async () => (await read()).body.gradedQuiz.students.find((s: { userId: number }) => s.userId === s2.id)
    expect(await row()).toMatchObject({ scores: { [released]: 1 }, pending: { [released]: 1 } })
    // the Student's own Scorebook section says the same
    const course = (await getCourseByKey(f.db, f.course))!
    const mine = await loadGradedQuizSection(f.db, course, new Date(), { userId: s2.id })
    expect(mine.students).toEqual([expect.objectContaining({ userId: s2.id, pending: { [released]: 1 } })])

    const review = { rubricIds: ["r1"], points: 0.5, reason: "", comment: "" }
    expect(await saveShortReview(f.db, { attemptId: a.id, questionId: "C3" }, review, f.ins.id, new Date())).toBe(true)
    expect(await row()).toMatchObject({ scores: { [released]: 1.5 }, pending: { [released]: 0 } })
  })

  it("a Student is refused (staff only)", async () => {
    expect((await read(s1.email)).status).toBe(403)
  })
})
