import { describe, it, expect } from "vitest"
import { validateCourseInput, validateCourseLanguage, validateCourseOffering } from "./validation"

const valid = { code: "01076021", year: 2567, semester: 1, nameTh: "โครงสร้างข้อมูล", nameEn: "Data Structures" }

describe("validateCourseInput", () => {
  it("requires code, Thai name, and English name", () => {
    const { valid: ok, errors } = validateCourseInput({ code: "", year: 2567, semester: 1, nameTh: "", nameEn: "" })
    expect(ok).toBe(false)
    expect(errors.code).toBeTruthy()
    expect(errors.nameTh).toBeTruthy()
    expect(errors.nameEn).toBeTruthy()
  })

  it("accepts a well-formed course (program optional)", () => {
    expect(validateCourseInput(valid).valid).toBe(true)
    expect(validateCourseInput({ ...valid, program: "วิศวกรรมคอมพิวเตอร์" }).valid).toBe(true)
  })

  it("treats an absent language as valid (defaults to Python downstream)", () => {
    expect(validateCourseInput(valid).valid).toBe(true)
  })

  it("accepts a supported language and rejects an unsupported one", () => {
    expect(validateCourseInput({ ...valid, language: "c" }).valid).toBe(true)
    const { valid: ok, errors } = validateCourseInput({ ...valid, language: "rust" })
    expect(ok).toBe(false)
    expect(errors.language).toBeTruthy()
  })

  it("editing a stored Course doesn't check its key — a semester-3 Course stays editable (#153)", () => {
    expect(validateCourseInput({ ...valid, semester: 3 }).errors.semester).toBeTruthy()
    expect(validateCourseInput({ ...valid, semester: 3 }, { isNew: false })).toEqual({ valid: true, errors: {} })
    expect(validateCourseInput({ ...valid, semester: 3, nameTh: "" }, { isNew: false }).errors).toEqual({
      nameTh: expect.any(String),
    })
  })
})

describe("validateCourseOffering — a Term is semester 1 or 2 (#153)", () => {
  it("accepts semester 1 and 2", () => {
    expect(validateCourseOffering(2569, 1).valid).toBe(true)
    expect(validateCourseOffering(2569, 2).valid).toBe(true)
  })

  it("rejects any other semester with one message — there is no semester 3", () => {
    for (const semester of [0, 3, 1.5, NaN]) {
      expect(validateCourseOffering(2569, semester)).toEqual({
        valid: false,
        errors: { semester: "ภาคการศึกษาต้องเป็น 1 หรือ 2" },
      })
    }
  })
})

describe("validateCourseLanguage", () => {
  it("accepts a supported language or an absent one", () => {
    expect(validateCourseLanguage("c")).toBeUndefined()
    expect(validateCourseLanguage(undefined)).toBeUndefined()
  })

  it("returns an error message for an unsupported language", () => {
    expect(validateCourseLanguage("rust")).toBeTruthy()
  })
})
