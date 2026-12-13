import { describe, it, expect } from "vitest"
import {
  ALL_FEATURES_ON,
  COURSE_FEATURES,
  featuresFromDisabled,
  disabledFeaturesOf,
  featureRuleError,
  parseCourseFeatures,
  setFeature,
  isFeatureAvailable,
  isFeatureInLanguage,
  featuresForLanguage,
  languageNote,
  featureChangeDetail,
  courseMenu,
  landingFor,
  courseHomeSection,
  courseHomePath,
  type CourseFeatures,
} from "./features"
import { getSidebarMenu, type Role } from "@/lib/roles"

const f = (syllabus: boolean, materials: boolean, quizzes: boolean, programming: boolean): CourseFeatures => ({
  syllabus,
  materials,
  quizzes,
  programming,
  "graded-quiz": true,
  lab: true,
  "usecase-game": true,
})

// Teaching Materials requires Syllabus — the only dependency between Course Features.
describe("featureRuleError (all 16 combinations)", () => {
  const combos: [boolean, boolean, boolean, boolean][] = []
  for (let i = 0; i < 16; i++) combos.push([!!(i & 8), !!(i & 4), !!(i & 2), !!(i & 1)])

  it.each(combos)("syllabus=%s materials=%s quizzes=%s programming=%s", (s, m, q, p) => {
    const broken = m && !s
    expect(featureRuleError(f(s, m, q, p), "cpp") !== undefined).toBe(broken)
  })
})

describe("stored form (switched-off list)", () => {
  it("an empty list means every Feature is on", () => {
    expect(featuresFromDisabled([])).toEqual(f(true, true, true, true))
    expect(featuresFromDisabled(null)).toEqual(ALL_FEATURES_ON)
  })

  it("lists only the switched-off Features, ignoring unknown names", () => {
    expect(featuresFromDisabled(["quizzes", "chat"])).toEqual(f(true, true, false, true))
    expect(disabledFeaturesOf(f(false, false, true, true))).toEqual(["syllabus", "materials"])
    expect(disabledFeaturesOf(ALL_FEATURES_ON)).toEqual([])
  })
})

describe("parseCourseFeatures", () => {
  const base = f(true, true, false, true)

  it("absent → the base setting", () => {
    expect(parseCourseFeatures(undefined, base, "cpp")).toEqual({ ok: true, features: base })
  })

  it("merges the sent booleans over the base", () => {
    expect(parseCourseFeatures({ quizzes: true, programming: false }, base, "cpp")).toEqual({
      ok: true,
      features: f(true, true, true, false),
    })
  })

  it("rejects a wrong-typed value", () => {
    for (const bad of [null, "all", 3, [], { quizzes: "yes" }]) {
      expect(parseCourseFeatures(bad, base, "cpp").ok).toBe(false)
    }
  })

  it("rejects Teaching Materials without Syllabus", () => {
    expect(parseCourseFeatures({ syllabus: false }, base, "cpp").ok).toBe(false)
    expect(parseCourseFeatures({ syllabus: false, materials: false }, base, "cpp")).toEqual({
      ok: true,
      features: f(false, false, false, true),
    })
  })
})

describe("setFeature (the dialog's checkbox)", () => {
  it("switching Syllabus off switches Teaching Materials off too", () => {
    expect(setFeature(ALL_FEATURES_ON, "syllabus", false, "cpp")).toEqual(f(false, false, true, true))
  })

  it("switching Syllabus back on leaves Teaching Materials off", () => {
    expect(setFeature(f(false, false, true, true), "syllabus", true, "cpp")).toEqual(f(true, false, true, true))
  })

  it("Teaching Materials can't be switched on without Syllabus", () => {
    expect(isFeatureAvailable(f(false, false, true, true), "materials", "cpp")).toBe(false)
    expect(setFeature(f(false, false, true, true), "materials", true, "cpp")).toEqual(f(false, false, true, true))
    expect(isFeatureAvailable(f(true, false, true, true), "materials", "cpp")).toBe(true)
  })

  it("other Features toggle on their own", () => {
    expect(setFeature(ALL_FEATURES_ON, "quizzes", false, "cpp")).toEqual(f(true, true, false, true))
  })
})

describe("featureChangeDetail (activity log)", () => {
  it("names what was switched, in Feature order", () => {
    expect(featureChangeDetail(ALL_FEATURES_ON, f(true, false, false, true))).toBe("ปิด เอกสารการสอน, ปิด Pre/Post-test")
    expect(featureChangeDetail(f(true, true, false, true), ALL_FEATURES_ON)).toBe("เปิด Pre/Post-test")
  })

  it("no change → null", () => {
    expect(featureChangeDetail(ALL_FEATURES_ON, ALL_FEATURES_ON)).toBeNull()
  })
})

describe("courseMenu — the active role's menu minus the course's switched-off Features (#124)", () => {
  const labels = (items: { label: string }[]) => items.map((i) => i.label)
  const cases: { role: Role; disabled: string[]; expected: string[] }[] = [
    {
      role: "Student",
      disabled: [],
      expected: ["ประมวลรายวิชา", "เอกสารการสอน", "งานที่ได้มอบหมาย", "Pre/Post-test", "Quiz", "Lab", "สมุดคะแนน"],
    },
    {
      role: "Student",
      disabled: ["quizzes"],
      expected: ["ประมวลรายวิชา", "เอกสารการสอน", "งานที่ได้มอบหมาย", "Quiz", "Lab", "สมุดคะแนน"],
    },
    {
      role: "Student",
      disabled: ["syllabus", "materials"],
      expected: ["งานที่ได้มอบหมาย", "Pre/Post-test", "Quiz", "Lab", "สมุดคะแนน"],
    },
    {
      role: "Student",
      disabled: ["materials", "graded-quiz"],
      expected: ["ประมวลรายวิชา", "งานที่ได้มอบหมาย", "Pre/Post-test", "Lab", "สมุดคะแนน"],
    },
    // The Scorebook stays while Graded Quizzes are on (#146)
    {
      role: "Student",
      disabled: ["programming"],
      expected: ["ประมวลรายวิชา", "เอกสารการสอน", "Pre/Post-test", "Quiz", "Lab", "สมุดคะแนน"],
    },
    { role: "Student", disabled: ["syllabus", "materials", "quizzes", "programming"], expected: ["Quiz", "Lab", "สมุดคะแนน"] },
    // The Scorebook stays with Labs (#163) …
    {
      role: "Student",
      disabled: ["programming", "graded-quiz"],
      expected: ["ประมวลรายวิชา", "เอกสารการสอน", "Pre/Post-test", "Lab", "สมุดคะแนน"],
    },
    // … and goes once no Feature with scores is on.
    { role: "Student", disabled: ["programming", "graded-quiz", "lab"], expected: ["ประมวลรายวิชา", "เอกสารการสอน", "Pre/Post-test"] },
    {
      role: "Student",
      disabled: ["syllabus", "materials", "quizzes", "programming", "graded-quiz", "lab"],
      expected: [],
    },
    {
      role: "TA",
      disabled: ["quizzes"],
      expected: ["ประมวลรายวิชา", "เอกสารการสอน", "รายชื่อนักศึกษา", "Quiz", "เกม Use Case", "โจทย์ปัญหา", "ตรวจงาน", "สมุดคะแนน"],
    },
    {
      role: "Instructor",
      disabled: ["quizzes"],
      expected: ["รายวิชา", "ประมวลรายวิชา", "เอกสารการสอน", "รายชื่อนักศึกษา", "Quiz", "Lab", "เกม Use Case", "โจทย์ปัญหา", "ตรวจงาน", "สมุดคะแนน"],
    },
    // Graded Quizzes sit right after Quizzes (#135), then Labs (#160).
    {
      role: "Instructor",
      disabled: [],
      expected: ["รายวิชา", "ประมวลรายวิชา", "เอกสารการสอน", "รายชื่อนักศึกษา", "Pre/Post-test", "Quiz", "Lab", "เกม Use Case", "โจทย์ปัญหา", "ตรวจงาน", "สมุดคะแนน"],
    },
    {
      role: "Instructor",
      disabled: ["graded-quiz"],
      expected: ["รายวิชา", "ประมวลรายวิชา", "เอกสารการสอน", "รายชื่อนักศึกษา", "Pre/Post-test", "Lab", "เกม Use Case", "โจทย์ปัญหา", "ตรวจงาน", "สมุดคะแนน"],
    },
    // Problems and Review go with Programming; the Gradebook stays with Graded Quizzes (#146)
    {
      role: "Instructor",
      disabled: ["programming"],
      expected: ["รายวิชา", "ประมวลรายวิชา", "เอกสารการสอน", "รายชื่อนักศึกษา", "Pre/Post-test", "Quiz", "Lab", "เกม Use Case", "สมุดคะแนน"],
    },
    {
      role: "TA",
      disabled: ["programming"],
      expected: ["ประมวลรายวิชา", "เอกสารการสอน", "รายชื่อนักศึกษา", "Pre/Post-test", "Quiz", "เกม Use Case", "สมุดคะแนน"],
    },
    {
      role: "Instructor",
      disabled: ["programming", "graded-quiz"],
      expected: ["รายวิชา", "ประมวลรายวิชา", "เอกสารการสอน", "รายชื่อนักศึกษา", "Pre/Post-test", "Lab", "เกม Use Case", "สมุดคะแนน"],
    },
    {
      role: "Instructor",
      disabled: ["programming", "graded-quiz", "lab"],
      expected: ["รายวิชา", "ประมวลรายวิชา", "เอกสารการสอน", "รายชื่อนักศึกษา", "Pre/Post-test", "เกม Use Case"],
    },
    // Labs are Admin/Instructor only for now (#160).
    {
      role: "Instructor",
      disabled: ["lab"],
      expected: ["รายวิชา", "ประมวลรายวิชา", "เอกสารการสอน", "รายชื่อนักศึกษา", "Pre/Post-test", "Quiz", "เกม Use Case", "โจทย์ปัญหา", "ตรวจงาน", "สมุดคะแนน"],
    },
    // The Use Case Game report (#14) sits after Labs, for staff only.
    {
      role: "Instructor",
      disabled: ["usecase-game"],
      expected: ["รายวิชา", "ประมวลรายวิชา", "เอกสารการสอน", "รายชื่อนักศึกษา", "Pre/Post-test", "Quiz", "Lab", "โจทย์ปัญหา", "ตรวจงาน", "สมุดคะแนน"],
    },
    // The Roster and the menus not tied to a course stay whatever is off.
    {
      role: "Admin",
      disabled: ["syllabus", "materials", "quizzes", "programming", "graded-quiz", "lab", "usecase-game"],
      expected: [
        "จัดการผู้ใช้",
        "บันทึกกิจกรรม",
        "รายวิชา",
        "รายชื่อนักศึกษา",
      ],
    },
  ]

  it.each(cases)("$role with $disabled off", ({ role, disabled, expected }) => {
    expect(labels(courseMenu(role, featuresFromDisabled(disabled)))).toEqual(expected)
  })

  it("with no active course, the role's whole menu", () => {
    expect(courseMenu("Student", null)).toEqual(getSidebarMenu("Student"))
  })
})

describe("courseHomeSection — where the breadcrumb's course-code crumb leads (#154)", () => {
  const cases: { role: Role; disabled: string[]; expected: string | null }[] = [
    { role: "Student", disabled: [], expected: "/syllabus" },
    { role: "Instructor", disabled: [], expected: "/syllabus" },
    { role: "TA", disabled: [], expected: "/syllabus" },
    // Admin/Instructor menus start with จัดการผู้ใช้ / รายวิชา — never a course page.
    { role: "Admin", disabled: [], expected: "/syllabus" },
    { role: "Student", disabled: ["syllabus", "materials"], expected: "/assignments" },
    { role: "Admin", disabled: ["syllabus", "materials"], expected: "/students" },
    { role: "Instructor", disabled: ["syllabus", "materials", "quizzes", "programming", "graded-quiz", "lab"], expected: "/students" },
    { role: "Student", disabled: ["materials"], expected: "/syllabus" },
    // The Roster is never switched off, so staff always have a course page.
    { role: "TA", disabled: ["syllabus", "materials", "quizzes", "programming", "graded-quiz", "lab"], expected: "/students" },
    { role: "Student", disabled: ["syllabus", "materials", "quizzes", "programming", "graded-quiz", "lab"], expected: null },
  ]

  it.each(cases)("$role with $disabled off → $expected", ({ role, disabled, expected }) => {
    expect(courseHomeSection(role, featuresFromDisabled(disabled))).toBe(expected)
  })

  it("courseHomePath puts the section inside the Course", () => {
    const course = { code: "01076021", year: 2569, semester: 2 }
    expect(courseHomePath("Student", { ...course, features: featuresFromDisabled([]) })).toBe(
      "/courses/01076021/2569/2/syllabus"
    )
    expect(courseHomePath("Student", { ...course, features: featuresFromDisabled([...COURSE_FEATURES]) })).toBeNull()
  })
})

describe("landingFor — where /dashboard sends the active role (#127)", () => {
  const cases: { role: Role; disabled: string[] | null; expected: string | null }[] = [
    { role: "Student", disabled: [], expected: "/syllabus" },
    { role: "Student", disabled: ["syllabus", "materials"], expected: "/assignments" },
    { role: "Student", disabled: ["materials"], expected: "/syllabus" },
    { role: "Student", disabled: ["syllabus", "materials", "programming"], expected: "/pre-post-tests" },
    { role: "Student", disabled: ["syllabus", "materials", "quizzes", "programming"], expected: "/graded-quizzes" },
    { role: "Student", disabled: ["syllabus", "materials", "quizzes", "programming", "graded-quiz", "lab"], expected: null },
    // No active course → the role's usual landing, which asks to pick a course.
    { role: "Student", disabled: null, expected: "/assignments" },
    { role: "Instructor", disabled: ["syllabus", "materials", "quizzes", "programming"], expected: "/students" },
    { role: "TA", disabled: [], expected: "/students" },
    { role: "Admin", disabled: ["programming"], expected: "/users" },
  ]

  it.each(cases)("$role with $disabled off → $expected", ({ role, disabled, expected }) => {
    expect(landingFor(role, disabled === null ? null : featuresFromDisabled(disabled))).toBe(expected)
  })
})

// Labs are checked by the Runner, so only a C++ course can have them (#160).
describe("Features by course language", () => {
  it("Labs exist only where the Runner can check the language", () => {
    expect(isFeatureInLanguage("lab", "cpp")).toBe(true)
    expect(isFeatureInLanguage("lab", "python")).toBe(false)
    expect(isFeatureInLanguage("lab", "c")).toBe(false)
    expect(isFeatureInLanguage("quizzes", "python")).toBe(true)
  })

  it("a setting in a language that can't have Labs reads them off", () => {
    expect(featuresForLanguage(ALL_FEATURES_ON, "python")).toEqual({ ...ALL_FEATURES_ON, lab: false })
    expect(featuresForLanguage(ALL_FEATURES_ON, "cpp")).toEqual(ALL_FEATURES_ON)
  })

  it("the dialog note names the languages; Features any language has get none", () => {
    expect(languageNote("lab")).toBe("เปิดได้เฉพาะรายวิชาภาษา C++")
    expect(languageNote("quizzes")).toBeNull()
  })

  it("Labs can't be switched on, nor sent on, in a Python course", () => {
    expect(isFeatureAvailable(ALL_FEATURES_ON, "lab", "python")).toBe(false)
    const off = { ...ALL_FEATURES_ON, lab: false }
    expect(setFeature(off, "lab", true, "python")).toEqual(off)
    expect(setFeature(off, "lab", true, "cpp").lab).toBe(true)
    expect(parseCourseFeatures({ lab: true }, ALL_FEATURES_ON, "python")).toEqual({
      ok: false,
      error: "Lab เปิดได้เฉพาะรายวิชาภาษา C++",
    })
    // Not sent: the stored "on" is read off for the language, no error.
    expect(parseCourseFeatures(undefined, ALL_FEATURES_ON, "python")).toEqual({ ok: true, features: off })
  })
})
