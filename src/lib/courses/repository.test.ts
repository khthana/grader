import { describe, it, expect, beforeEach } from "vitest"
import {
  createCourse,
  getCourseByKey,
  listCoursesForUser,
  assignInstructor,
  updateCourse,
  deleteCourse,
  getCourseCascadeCounts,
  setCourseInstructors,
  listCourseInstructors,
  searchStaffCandidates,
} from "./repository"
import { createUser, assignRole } from "@/lib/users/repository"
import { createEnrollment, getEnrollmentByUser } from "@/lib/enrollments/repository"
import { createProblem } from "@/lib/problems/repository"
import { createSubmission } from "@/lib/submissions/repository"
import { getWeekByNo } from "@/lib/weeks/repository"
import { courseFixture, freshDb, type Queryable } from "@/lib/test-support/db"
import type { CourseKey } from "./types"

const KEY: CourseKey = { code: "C01", year: 2567, semester: 1 }
const course1 = { code: "C01", year: 2567, semester: 1 as const, nameTh: "ก", nameEn: "A" }
const course2 = { code: "C02", year: 2567, semester: 1 as const, nameTh: "ข", nameEn: "B" }

describe("course repository", () => {
  let db: Queryable

  beforeEach(() => {
    db = freshDb()
  })

  it("creates a course and reads it back by key", async () => {
    const created = await createCourse(db, {
      code: "01076021",
      year: 2567,
      semester: 1,
      nameTh: "โครงสร้างข้อมูลและอัลกอริทึม",
      nameEn: "Data Structures and Algorithms",
      program: "วิศวกรรมคอมพิวเตอร์",
    })

    expect(created.code).toBe("01076021")
    expect(created.year).toBe(2567)
    expect(created.semester).toBe(1)

    const found = await getCourseByKey(db, created)
    expect(found).not.toBeNull()
    expect(found?.code).toBe("01076021")
    expect(found?.nameTh).toBe("โครงสร้างข้อมูลและอัลกอริทึม")
    expect(found?.nameEn).toBe("Data Structures and Algorithms")
    expect(found?.program).toBe("วิศวกรรมคอมพิวเตอร์")
  })

  it("defaults a course's language to python and round-trips an explicit one", async () => {
    const py = await createCourse(db, course1)
    expect(py.language).toBe("python")

    const c = await createCourse(db, { ...course2, language: "c" })
    expect(c.language).toBe("c")
    expect((await getCourseByKey(db, course2))?.language).toBe("c")
  })

  it("updateCourse can change the language and leaves it untouched when omitted", async () => {
    await createCourse(db, { ...course1, language: "c" })
    // names-only update keeps the existing language
    await updateCourse(db, KEY, { nameTh: "ก2", nameEn: "A2", program: null })
    expect((await getCourseByKey(db, KEY))?.language).toBe("c")
    // explicit language update changes it
    await updateCourse(db, KEY, { nameTh: "ก2", nameEn: "A2", program: null, language: "python" })
    expect((await getCourseByKey(db, KEY))?.language).toBe("python")
  })

  it("enforces (code, year, semester) uniqueness — same code different semester is ok", async () => {
    await createCourse(db, { code: "X", year: 2567, semester: 1, nameTh: "ก", nameEn: "A" })
    // same code, same year, same semester → conflict
    await expect(
      createCourse(db, { code: "X", year: 2567, semester: 1, nameTh: "ข", nameEn: "B" })
    ).rejects.toThrow()
    // same code, different semester → ok
    const s2 = await createCourse(db, { code: "X", year: 2567, semester: 2, nameTh: "ข", nameEn: "B" })
    expect(s2.semester).toBe(2)
  })

  it("lists every course for an Admin, regardless of assignment", async () => {
    const admin = await createUser(db, { email: "admin@kmitl.ac.th", name: "Admin" })
    await assignRole(db, admin.id, "Admin")
    await createCourse(db, { code: "C1", year: 2567, semester: 1, nameTh: "หนึ่ง", nameEn: "One" })
    await createCourse(db, { code: "C2", year: 2567, semester: 1, nameTh: "สอง", nameEn: "Two" })

    const courses = await listCoursesForUser(db, admin.id, ["Admin"])
    expect(courses.map((c) => c.code).sort()).toEqual(["C1", "C2"])
  })

  it("lists only assigned courses for a non-admin instructor", async () => {
    const instructor = await createUser(db, { email: "ins@kmitl.ac.th", name: "Ins" })
    await assignRole(db, instructor.id, "Instructor")
    const mine = await createCourse(db, { code: "MINE", year: 2567, semester: 1, nameTh: "ของฉัน", nameEn: "Mine" })
    await createCourse(db, { code: "OTHER", year: 2567, semester: 1, nameTh: "อื่น", nameEn: "Other" })
    await assignInstructor(db, mine, instructor.id)

    const courses = await listCoursesForUser(db, instructor.id, ["Instructor"])
    expect(courses.map((c) => c.code)).toEqual(["MINE"])
  })

  it("lists the newest Term first, then by code — for an Admin and for a linked user (#152)", async () => {
    const admin = await createUser(db, { email: "admin@kmitl.ac.th", name: "Admin" })
    await assignRole(db, admin.id, "Admin")
    const ins = await createUser(db, { email: "ins@kmitl.ac.th", name: "Ins" })
    await assignRole(db, ins.id, "Instructor")
    for (const [code, year, semester] of [
      ["B", 2569, 2],
      ["A", 2569, 1],
      ["A", 2570, 1],
      ["A", 2569, 2],
    ] as const) {
      const key = await createCourse(db, { code, year, semester, nameTh: code, nameEn: code })
      await assignInstructor(db, key, ins.id)
    }
    const order = ["A 1/2570", "A 2/2569", "B 2/2569", "A 1/2569"]
    const terms = (cs: { code: string; year: number; semester: number }[]) =>
      cs.map((c) => `${c.code} ${c.semester}/${c.year}`)
    expect(terms(await listCoursesForUser(db, admin.id, ["Admin"]))).toEqual(order)
    expect(terms(await listCoursesForUser(db, ins.id, ["Instructor"]))).toEqual(order)
  })

  it("returns no courses for a user with no assignments", async () => {
    const ta = await createUser(db, { email: "ta@kmitl.ac.th", name: "TA" })
    await assignRole(db, ta.id, "TA")
    await createCourse(db, { code: "X", year: 2567, semester: 1, nameTh: "เอ็กซ์", nameEn: "X" })

    expect(await listCoursesForUser(db, ta.id, ["TA"])).toEqual([])
  })
})

describe("updateCourse", () => {
  let db: Queryable
  beforeEach(() => { db = freshDb() })

  it("updates a course's fields and reflects them on read", async () => {
    const c = await createCourse(db, { ...KEY, nameTh: "เก่า", nameEn: "Old", program: "ก" })

    const updated = await updateCourse(db, c, { nameTh: "ใหม่", nameEn: "New", program: "ข" })
    expect(updated?.nameTh).toBe("ใหม่")
    expect(updated?.nameEn).toBe("New")
    expect(updated?.program).toBe("ข")

    const found = await getCourseByKey(db, c)
    expect(found?.nameTh).toBe("ใหม่")
    expect(found?.program).toBe("ข")
  })

  it("returns null for an unknown course", async () => {
    expect(
      await updateCourse(db, { code: "NOPE", year: 2567, semester: 1 }, { nameTh: "x", nameEn: "X" })
    ).toBeNull()
  })
})

describe("deleteCourse", () => {
  let db: Queryable
  beforeEach(() => { db = freshDb() })

  it("removes the course and cascades its enrollments", async () => {
    const course = await createCourse(db, course1)
    const stu = await createUser(db, { email: "s@kmitl.ac.th", name: "S", idCode: "1" })
    await assignRole(db, stu.id, "Student")
    await createEnrollment(db, {
      courseCode: course.code,
      courseYear: course.year,
      courseSemester: course.semester,
      userId: stu.id,
    })

    expect(await deleteCourse(db, course)).toBe(true)
    expect(await getCourseByKey(db, course)).toBeNull()
    // enrollment cascaded
    expect(await getEnrollmentByUser(db, course, stu.id)).toBeNull()
    // user survives
    const { rows } = await db.query<{ id: number }>("SELECT id FROM users WHERE id = $1", [stu.id])
    expect(rows).toHaveLength(1)
  })

  it("returns false for an unknown course", async () => {
    expect(await deleteCourse(db, { code: "NOPE", year: 2567, semester: 1 })).toBe(false)
  })
})

describe("getCourseCascadeCounts", () => {
  it("reports all zeros for a freshly-seeded course (weeks/instructors don't count)", async () => {
    const { db, course } = await courseFixture()
    expect(await getCourseCascadeCounts(db, course)).toEqual({
      students: 0,
      problems: 0,
      submissions: 0,
    })
  })

  it("counts enrolled students, problems, and submissions", async () => {
    const { db, course } = await courseFixture()
    const week = await getWeekByNo(db, course, 1)
    const stu = await createUser(db, { email: "s@kmitl.ac.th", name: "S", idCode: "1" })
    await assignRole(db, stu.id, "Student")
    await createEnrollment(db, {
      courseCode: course.code,
      courseYear: course.year,
      courseSemester: course.semester,
      userId: stu.id,
    })
    const problem = await createProblem(db, {
      courseCode: course.code,
      courseYear: course.year,
      courseSemester: course.semester,
      weekId: week!.id,
      title: "P1",
    })
    await createSubmission(db, {
      problemId: problem.id,
      userId: stu.id,
      courseCode: course.code,
      courseYear: course.year,
      courseSemester: course.semester,
      code: "print(1)",
      language: "python",
      pointsEarned: 10,
      pointsMax: 10,
      isLate: false,
      results: [],
    })

    expect(await getCourseCascadeCounts(db, course)).toEqual({
      students: 1,
      problems: 1,
      submissions: 1,
    })
  })

  it("scopes counts to the given course only", async () => {
    const { db, course } = await courseFixture()
    const other = await createCourse(db, course2)
    const stu = await createUser(db, { email: "s@kmitl.ac.th", name: "S", idCode: "1" })
    await assignRole(db, stu.id, "Student")
    await createEnrollment(db, {
      courseCode: other.code,
      courseYear: other.year,
      courseSemester: other.semester,
      userId: stu.id,
    })

    expect(await getCourseCascadeCounts(db, course)).toEqual({
      students: 0,
      problems: 0,
      submissions: 0,
    })
  })
})

describe("setCourseInstructors", () => {
  let db: Queryable
  beforeEach(() => { db = freshDb() })

  async function staff(email: string) {
    const u = await createUser(db, { email, name: email })
    await assignRole(db, u.id, "Instructor")
    return u
  }

  it("replaces the assignment set: adds new, revokes dropped", async () => {
    const course = await createCourse(db, course1)
    const a = await staff("a@kmitl.ac.th")
    const b = await staff("b@kmitl.ac.th")
    const c = await staff("c@kmitl.ac.th")
    await assignInstructor(db, course, a.id)

    await setCourseInstructors(db, course, [b.id, c.id])

    const ids = (await listCourseInstructors(db, course)).map((s) => s.id).sort()
    expect(ids).toEqual([b.id, c.id].sort())
  })

  // Full Name (#133): each staff member carries the Title apart from the name.
  it("lists each staff member's Title apart from the name (null when they have none)", async () => {
    const course = await createCourse(db, course1)
    const titled = await createUser(db, { email: "t@kmitl.ac.th", name: "สมศรี รักเรียน", titleTh: "ผศ.ดร." })
    const plain = await staff("p@kmitl.ac.th")
    await setCourseInstructors(db, course, [titled.id, plain.id])

    const byId = new Map((await listCourseInstructors(db, course)).map((s) => [s.id, s]))
    expect(byId.get(titled.id)).toMatchObject({ title: "ผศ.ดร.", name: "สมศรี รักเรียน" })
    expect(byId.get(plain.id)?.title).toBeNull()
  })

  it("can clear the staff list entirely", async () => {
    const course = await createCourse(db, course1)
    const a = await staff("a@kmitl.ac.th")
    await assignInstructor(db, course, a.id)

    await setCourseInstructors(db, course, [])
    expect(await listCourseInstructors(db, course)).toEqual([])
  })

  it("drives listCoursesForUser entitlement: assigned users see the course, dropped ones don't", async () => {
    const course = await createCourse(db, course1)
    const a = await staff("a@kmitl.ac.th")
    const b = await staff("b@kmitl.ac.th")

    await setCourseInstructors(db, course, [a.id])
    expect((await listCoursesForUser(db, a.id, ["Instructor"])).map((c) => c.code)).toEqual(["C01"])
    expect(await listCoursesForUser(db, b.id, ["Instructor"])).toEqual([])

    await setCourseInstructors(db, course, [b.id])
    expect(await listCoursesForUser(db, a.id, ["Instructor"])).toEqual([])
    expect((await listCoursesForUser(db, b.id, ["Instructor"])).map((c) => c.code)).toEqual(["C01"])
  })
})

describe("searchStaffCandidates", () => {
  let db: Queryable
  beforeEach(() => { db = freshDb() })

  it("returns only Instructor/TA users matching the search, with their roles", async () => {
    const ins = await createUser(db, { email: "alice@kmitl.ac.th", name: "Alice" })
    await assignRole(db, ins.id, "Instructor")
    const ta = await createUser(db, { email: "bob@kmitl.ac.th", name: "Bob" })
    await assignRole(db, ta.id, "TA")
    const student = await createUser(db, { email: "carol@kmitl.ac.th", name: "Carol" })
    await assignRole(db, student.id, "Student")

    const all = await searchStaffCandidates(db, "")
    expect(all.map((u) => u.email).sort()).toEqual(["alice@kmitl.ac.th", "bob@kmitl.ac.th"])
    expect(all.find((u) => u.email === "alice@kmitl.ac.th")?.roles).toContain("Instructor")

    const byName = await searchStaffCandidates(db, "bob")
    expect(byName.map((u) => u.email)).toEqual(["bob@kmitl.ac.th"])
  })

  it("carries each candidate's Title apart from the name (null when they have none)", async () => {
    const titled = await createUser(db, { email: "t@kmitl.ac.th", name: "สมศรี รักเรียน", titleTh: "ผศ.ดร." })
    await assignRole(db, titled.id, "Instructor")
    const plain = await createUser(db, { email: "p@kmitl.ac.th", name: "Plain" })
    await assignRole(db, plain.id, "TA")

    const byId = new Map((await searchStaffCandidates(db, "")).map((u) => [u.id, u]))
    expect(byId.get(titled.id)).toMatchObject({ title: "ผศ.ดร.", name: "สมศรี รักเรียน" })
    expect(byId.get(plain.id)?.title).toBeNull()
  })
})
