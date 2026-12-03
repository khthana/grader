import { describe, it, expect } from "vitest"
import { resolveLegacyRedirect } from "./legacy-redirect"
import { ALL_FEATURES_ON, featuresFromDisabled } from "./features"

const course = { code: "C01", year: 2567, semester: 1 }
const on = { features: ALL_FEATURES_ON }
const student = { staff: false, manager: false, course: on }
const ta = { staff: true, manager: false, course: on }
const instructor = { staff: true, manager: true, course: on }

describe("resolveLegacyRedirect (#81)", () => {
  it("asks to pick a course when there is no active course", () => {
    expect(resolveLegacyRedirect(null, null, { section: "gradebook", requires: "staff" })).toEqual({
      kind: "pick-course",
    })
  })

  it("redirects staff of the active course to its section", () => {
    expect(resolveLegacyRedirect(course, ta, { section: "gradebook", requires: "staff" })).toEqual({
      kind: "redirect",
      path: "/courses/C01/2567/1/gradebook",
    })
    expect(resolveLegacyRedirect(course, instructor, { section: "review", requires: "manager" })).toEqual({
      kind: "redirect",
      path: "/courses/C01/2567/1/review",
    })
  })

  it("routes anyone linked to the active course to its Pre/Post-tests — students too", () => {
    for (const access of [ta, student]) {
      expect(resolveLegacyRedirect(course, access, { section: "pre-post-tests", requires: "linked" })).toEqual({
        kind: "redirect",
        path: "/courses/C01/2567/1/pre-post-tests",
      })
    }
    expect(resolveLegacyRedirect(course, null, { section: "pre-post-tests", requires: "linked" }).kind).toBe("not-found")
  })

  it("404s a user who is only a student in the active course — whatever their global role", () => {
    expect(resolveLegacyRedirect(course, student, { section: "gradebook", requires: "staff" }).kind).toBe("not-found")
  })

  it("404s a TA on review (manager only)", () => {
    expect(resolveLegacyRedirect(course, ta, { section: "review", requires: "manager" }).kind).toBe("not-found")
  })

  it("404s when the user has no access to the active course at all", () => {
    expect(resolveLegacyRedirect(course, null, { section: "gradebook", requires: "staff" }).kind).toBe("not-found")
  })

  it("404s a section whose Course Feature is off in the active course — for every role (#124)", () => {
    const quizzesOff = { course: { features: featuresFromDisabled(["quizzes"]) } }
    for (const access of [student, ta, instructor]) {
      const res = resolveLegacyRedirect(course, { ...access, ...quizzesOff }, { section: "pre-post-tests", requires: "linked" })
      expect(res.kind).toBe("not-found")
    }
    // Other sections of that course are unaffected.
    expect(
      resolveLegacyRedirect(course, { ...instructor, ...quizzesOff }, { section: "gradebook", requires: "staff" }).kind
    ).toBe("redirect")
  })

  it("404s legacy /syllabus and /materials when their Course Feature is off (#125)", () => {
    const off = (disabled: string[]) => ({ ...student, course: { features: featuresFromDisabled(disabled) } })
    expect(resolveLegacyRedirect(course, off(["syllabus", "materials"]), { section: "syllabus", requires: "linked" }).kind).toBe("not-found")
    expect(resolveLegacyRedirect(course, off(["materials"]), { section: "materials", requires: "linked" }).kind).toBe("not-found")
    expect(resolveLegacyRedirect(course, off(["materials"]), { section: "syllabus", requires: "linked" }).kind).toBe("redirect")
  })

  it("404s the programming shortcuts when Programming Assignments is off (#126)", () => {
    const off = { ...instructor, course: { features: featuresFromDisabled(["programming"]) } }
    for (const section of ["problems", "review", "assignments"] as const) {
      expect(resolveLegacyRedirect(course, off, { section, requires: "linked" }).kind, section).toBe("not-found")
    }
    expect(resolveLegacyRedirect(course, off, { section: "pre-post-tests", requires: "linked" }).kind).toBe("redirect")
  })

  it("the Gradebook and Scorebook shortcuts follow Programming, Graded Quizzes or Labs (#146, #163)", () => {
    const off = (disabled: string[]) => ({ ...instructor, course: { features: featuresFromDisabled(disabled) } })
    for (const section of ["gradebook", "scorebook"] as const) {
      expect(resolveLegacyRedirect(course, off(["programming"]), { section, requires: "linked" }).kind, section).toBe("redirect")
      expect(resolveLegacyRedirect(course, off(["graded-quiz"]), { section, requires: "linked" }).kind, section).toBe("redirect")
      expect(
        resolveLegacyRedirect(course, off(["programming", "graded-quiz"]), { section, requires: "linked" }).kind,
        section
      ).toBe("redirect")
      expect(
        resolveLegacyRedirect(course, off(["programming", "graded-quiz", "lab"]), { section, requires: "linked" }).kind,
        section
      ).toBe("not-found")
    }
  })
})
