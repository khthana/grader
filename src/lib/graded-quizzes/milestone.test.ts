// A Milestone Check (#219): a Graded Quiz of kind check, tied to one Project
// Milestone, sat like a Quiz but never part of the Graded Quiz grade.
import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { courseFixture, setTestDb, type CourseFixture } from "@/lib/test-support/db"
import { createCourse, updateCourse } from "@/lib/courses/repository"
import { getWeekByNo } from "@/lib/weeks/repository"
import { duplicateCourseOffering } from "@/lib/courses/duplicate"
import { seedMilestoneCheck } from "@/lib/test-support/graded-quiz"
import { seedProjectMilestone } from "@/lib/test-support/lab"
import { deleteLab } from "@/lib/labs/repository"
import exitTicket from "./fixtures/exit-ticket.json"
import { parseGradedQuizImport } from "./import"
import { kindRules } from "./kind"
import { getGradedQuizForCourse, listGradedQuizzes } from "./repository"
import { shortQuestions } from "./grading-queue"
import { copyCheckMilestones, listMilestoneOptions, readCheckMilestone } from "./milestone"

describe("the check kind's rules", () => {
  it("is sat like a Quiz (Make-ups, anti-cheat) but never counts toward the grade", () => {
    expect(kindRules("check")).toMatchObject({
      label: "Milestone Check",
      countsTowardGrade: false,
      scoresShortAnswers: false,
      makeUps: true,
      antiCheat: true,
      homeCard: false,
      classReport: false,
      milestone: true,
    })
    expect(kindRules("quiz").milestone).toBe(false)
    expect(kindRules("exit").milestone).toBe(false)
  })

  it("its short questions are not scored, as for an Exit Ticket", () => {
    const r = parseGradedQuizImport({ ...exitTicket, kind: "check" }, { language: "cpp" })
    if (!r.ok) throw new Error(JSON.stringify(r.errors))
    expect(r.quiz.kind).toBe("check")
    const short = r.quiz.sections.flatMap((s) => s.questions).find((q) => q.type === "short")!
    expect(short).toMatchObject({ points: 0, notScored: true })
    expect(shortQuestions(r.quiz)).toEqual([])
  })
})

describe("the tie to a Project Milestone", () => {
  let f: CourseFixture
  beforeEach(async () => {
    f = await courseFixture()
    setTestDb(f.db)
    await updateCourse(f.db, f.course, { nameTh: f.course.nameTh, nameEn: f.course.nameEn, language: "cpp" })
  })
  afterEach(() => setTestDb(null))

  it("lists only the course's Labs marked as a Project Milestone", async () => {
    await seedProjectMilestone(f.db, f.course, f.ins.id, { title: "Lab 1", category: "lab" })
    const m1 = await seedProjectMilestone(f.db, f.course, f.ins.id, { title: "M1" })
    expect(await listMilestoneOptions(f.db, f.course)).toEqual([{ id: m1, title: "M1", weekNo: null }])
  })

  it("a check must name a Project Milestone of this course", async () => {
    const lab = await seedProjectMilestone(f.db, f.course, f.ins.id, { category: "lab" })
    const m1 = await seedProjectMilestone(f.db, f.course, f.ins.id, { title: "M1" })
    const other = { code: "C02", year: 2567, semester: 1 }
    await createCourse(f.db, { ...other, nameTh: "อื่น", nameEn: "Other" })
    const elsewhere = await seedProjectMilestone(f.db, other, f.ins.id, { title: "M1" })

    expect(await readCheckMilestone(f.db, f.course, "check", m1)).toEqual({ ok: true, milestone: { id: m1, title: "M1", weekNo: null } })
    for (const raw of [undefined, null, "1", 0, lab, elsewhere]) {
      expect((await readCheckMilestone(f.db, f.course, "check", raw)).ok).toBe(false)
    }
  })

  it("a Quiz or an Exit Ticket takes none, whatever is sent", async () => {
    const m1 = await seedProjectMilestone(f.db, f.course, f.ins.id)
    expect(await readCheckMilestone(f.db, f.course, "quiz", m1)).toEqual({ ok: true, milestone: null })
    expect(await readCheckMilestone(f.db, f.course, "exit", m1)).toEqual({ ok: true, milestone: null })
  })

  it("is stored on the record, and a deleted Lab leaves the check untied", async () => {
    const m1 = await seedProjectMilestone(f.db, f.course, f.ins.id)
    const id = await seedMilestoneCheck(f.db, f.course, f.ins.id, m1)
    expect((await getGradedQuizForCourse(f.db, f.course, id))?.milestoneLabId).toBe(m1)
    await deleteLab(f.db, f.course, m1)
    expect((await getGradedQuizForCourse(f.db, f.course, id))?.milestoneLabId).toBeNull()
  })

  describe("Course Duplication", () => {
    const target = () => ({ code: f.course.code, year: f.course.year, semester: 2 })
    const duplicate = () => duplicateCourseOffering(f.db, f.course, { year: target().year, semester: 2 }, f.ins.id)

    it("ties each copied check to the copied Milestone of the same week and title", async () => {
      const week3 = (await getWeekByNo(f.db, f.course, 3))!
      await seedProjectMilestone(f.db, f.course, f.ins.id, { weekId: week3.id, title: "M1" })
      const m2 = await seedProjectMilestone(f.db, f.course, f.ins.id, { weekId: week3.id, title: "M2" })
      await seedMilestoneCheck(f.db, f.course, f.ins.id, m2)

      await duplicate()

      const [copy] = await listGradedQuizzes(f.db, target())
      const copiedM2 = (await listMilestoneOptions(f.db, target())).find((m) => m.title === "M2")!
      expect(copy).toMatchObject({ kind: "check", milestoneLabId: copiedM2.id })
      expect(copiedM2.id).not.toBe(m2)
    })

    it("an untied check is copied untied", async () => {
      await seedMilestoneCheck(f.db, f.course, f.ins.id, null)
      await duplicate()
      const [copy] = await listGradedQuizzes(f.db, target())
      expect(copy).toMatchObject({ kind: "check", milestoneLabId: null })
    })

    it("a check whose Milestone has no copy stays untied", async () => {
      const m1 = await seedProjectMilestone(f.db, f.course, f.ins.id, { title: "M1" })
      await seedMilestoneCheck(f.db, f.course, f.ins.id, m1)
      const other = { code: "C09", year: 2568, semester: 1 }
      await createCourse(f.db, { ...other, nameTh: "อื่น", nameEn: "Other" })
      // Copy the checks alone (no Labs there yet): nothing to tie to.
      await f.db.query(
        `INSERT INTO graded_quizzes (course_code, course_year, course_semester, quiz_key, kind, title, description, time_limit_min)
         VALUES ($1, $2::int, $3::int, 'TEST-check', 'check', 't', '', 10)`,
        [other.code, other.year, other.semester]
      )
      await copyCheckMilestones(f.db, f.course, other)
      const { rows } = await f.db.query(`SELECT milestone_lab_id FROM graded_quizzes WHERE course_code = 'C09'`)
      expect(rows[0].milestone_lab_id).toBeNull()
    })
  })
})
