import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { courseFixture, setTestDb } from "@/lib/test-support/db"
import type { CourseFixture } from "@/lib/test-support/db"
import { getCourseByKey, updateCourse } from "@/lib/courses/repository"
import { getWeekByNo } from "@/lib/weeks/repository"
import {
  addGradedQuizVersion,
  createGradedQuiz,
  getGradedQuizForCourse,
  listGradedQuizzes,
  listVersionNos,
  setGradedQuizReleased,
  setGradedQuizWeek,
  setTimeLimitOverride,
} from "@/lib/graded-quizzes/repository"
import { listSittingWindows } from "@/lib/graded-quizzes/windows"
import { isGradedQuizLocked } from "@/lib/graded-quizzes/attempt-repository"
import { canOpenSitting } from "@/lib/graded-quizzes/verify-status"
import type { VerifyReport } from "@/lib/graded-quizzes/verify"
import { PASSED, seedAttempt, seedExitTicket, seedGradedQuiz, setSittingWindow } from "@/lib/test-support/graded-quiz"
import { seedStudent } from "@/lib/test-support/quiz"
import { duplicateCourseOffering } from "./duplicate"

// Course duplication copies Graded Quizzes (#147, ADR 0006 / 0014).
describe("duplicateCourseOffering — Graded Quizzes", () => {
  let f: CourseFixture
  const target = () => ({ code: f.course.code, year: f.course.year, semester: 2 })
  const duplicate = () => duplicateCourseOffering(f.db, f.course, { year: target().year, semester: 2 }, f.ins.id)

  beforeEach(async () => {
    f = await courseFixture()
    setTestDb(f.db)
    await updateCourse(f.db, f.course, { nameTh: f.course.nameTh, nameEn: f.course.nameEn, language: "cpp" })
  })
  afterEach(() => setTestDb(null))

  it("copies each Graded Quiz as one Version — the current one, with its verify status and report", async () => {
    const id = await seedGradedQuiz(f.db, f.course, f.ins.id)
    const v1 = (await getGradedQuizForCourse(f.db, f.course, id))!
    const v2Report: VerifyReport = { ...PASSED, verifiedAt: "2026-12-02T00:00:00.000Z" }
    const content = { ...v1.content, title: "Quiz W3 (แก้)" }
    await addGradedQuizVersion(f.db, id, { weekId: null, content, createdBy: f.ins.id, verification: v2Report })

    await duplicate()

    const [copy] = await listGradedQuizzes(f.db, target())
    const detail = (await getGradedQuizForCourse(f.db, target(), copy.id))!
    expect(detail.versionNo).toBe(1)
    expect((await listVersionNos(f.db, copy.id)).size).toBe(1)
    expect(detail.content).toEqual(content)
    expect(detail.title).toBe("Quiz W3 (แก้)")
    expect(detail.key).toBe(v1.key)
    expect(detail.maxScore).toBe(v1.maxScore)
    expect(detail.verifyStatus).toBe("passed")
    expect(detail.verifyReport).toEqual(v2Report)
    // A passed original opens a window on the copy at once.
    expect(canOpenSitting(detail.verifyStatus)).toBe(true)
  })

  it("an Exit Ticket stays an Exit Ticket (#194)", async () => {
    await seedGradedQuiz(f.db, f.course, f.ins.id)
    await seedExitTicket(f.db, f.course, f.ins.id)

    await duplicate()

    expect((await listGradedQuizzes(f.db, target())).map((q) => q.kind)).toEqual(["quiz", "exit"])
  })

  it("keeps a failed or pending Version's status — the copy can't open until verified again", async () => {
    const id = await seedGradedQuiz(f.db, f.course, f.ins.id)
    const quiz = (await getGradedQuizForCourse(f.db, f.course, id))!
    const failed: VerifyReport = { ...PASSED, status: "failed" }
    await addGradedQuizVersion(f.db, id, { weekId: null, content: quiz.content, createdBy: f.ins.id, verification: failed })

    await duplicate()

    const [copy] = await listGradedQuizzes(f.db, target())
    expect(copy.verifyStatus).toBe("failed")
    expect(canOpenSitting(copy.verifyStatus)).toBe(false)
  })

  it("matches the Week by number, keeps an unbound one unbound and copies the time per person", async () => {
    const bound = await seedGradedQuiz(f.db, f.course, f.ins.id)
    await setGradedQuizWeek(f.db, bound, (await getWeekByNo(f.db, f.course, 3))!.id)
    await setTimeLimitOverride(f.db, bound, 30)
    const source = (await getGradedQuizForCourse(f.db, f.course, bound))!
    await addGradedQuizVersion(f.db, bound, { weekId: source.weekId, content: source.content, createdBy: f.ins.id, verification: PASSED })
    // a second quiz needs its own key
    const other = { ...source.content, key: "w04-quiz", title: "Quiz W4" }
    await createGradedQuiz(f.db, f.course, { weekId: null, content: other, createdBy: f.ins.id, verification: PASSED })

    await duplicate()

    const copies = await listGradedQuizzes(f.db, target())
    expect(copies.map((q) => q.title)).toEqual([source.title, "Quiz W4"])
    expect(copies[0].weekId).toBe((await getWeekByNo(f.db, target(), 3))!.id)
    expect(copies[0].weekNo).toBe(3)
    expect(copies[0].timeLimitOverrideMin).toBe(30)
    expect(copies[1].weekId).toBeNull()
    expect(copies[1].timeLimitOverrideMin).toBeNull()
  })

  it("never copies windows, attempts or the release — the copy starts unlocked and unreleased", async () => {
    const id = await seedGradedQuiz(f.db, f.course, f.ins.id)
    await setSittingWindow(f.db, id, "", "open")
    const s = await seedStudent(f.db, f.course, null)
    await seedAttempt(f.db, f.course, id, s.id, { startedMinAgo: 1, deadlineInMs: 60_000 })
    await setGradedQuizReleased(f.db, id, new Date())

    await duplicate()

    const [copy] = await listGradedQuizzes(f.db, target())
    expect(copy.releasedAt).toBeNull()
    expect(await listSittingWindows(f.db, copy.id)).toEqual([])
    expect(await isGradedQuizLocked(f.db, copy.id)).toBe(false)
    // the source is untouched
    expect(await isGradedQuizLocked(f.db, id)).toBe(true)
  })

  it("copies the Course's Category Score settings (Graded Quiz and Lab — #163)", async () => {
    await updateCourse(f.db, f.course, {
      nameTh: f.course.nameTh,
      nameEn: f.course.nameEn,
      gradedQuizCategory: { scaleTo: 12.5, dropLowest: 2 },
      labCategory: { scaleTo: 40, dropLowest: 1 },
    })

    await duplicate()

    const copy = (await getCourseByKey(f.db, target()))!
    expect(copy.gradedQuizCategory).toEqual({ scaleTo: 12.5, dropLowest: 2 })
    expect(copy.labCategory).toEqual({ scaleTo: 40, dropLowest: 1 })
  })
})
