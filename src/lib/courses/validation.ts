// Pure validation for a course (create + edit form). program is optional.

import { isSupportedLanguage } from "@/lib/languages"
import { isSemester } from "./term"

export interface CourseInput {
  code: string
  year: number
  semester: number
  nameTh: string
  nameEn: string
  program?: string
  language?: string
}

export interface ValidationResult {
  valid: boolean
  errors: Record<string, string>
}

function isBlank(value: string | undefined): boolean {
  return !value || value.trim() === ""
}

// Validate the (year, semester) that identify a course offering. Shared by
// course create and by course duplication's target key. A stored Course is
// never re-validated — see validateCourseInput's `isNew` (#153).
export function validateCourseOffering(year: number, semester: number): ValidationResult {
  const errors: Record<string, string> = {}
  if (!Number.isInteger(year) || year < 2500 || year > 2700)
    errors.year = "ปีการศึกษาไม่ถูกต้อง (พ.ศ. 2500–2700)"
  if (!isSemester(semester)) errors.semester = "ภาคการศึกษาต้องเป็น 1 หรือ 2"
  return { valid: Object.keys(errors).length === 0, errors }
}

// Language is optional (absent → Python downstream); reject only a value that
// isn't a supported language. Shared by course create and course edit.
export function validateCourseLanguage(language: string | undefined): string | undefined {
  if (language !== undefined && !isSupportedLanguage(language)) return "ภาษาที่เลือกไม่รองรับ"
  return undefined
}

// `isNew: false` = editing a stored Course: its key (year/semester) can't
// change, so it isn't checked — a stored semester-3 Course stays editable (#153).
export function validateCourseInput(input: CourseInput, { isNew = true }: { isNew?: boolean } = {}): ValidationResult {
  const errors: Record<string, string> = isNew
    ? { ...validateCourseOffering(input.year, input.semester).errors }
    : {}

  if (isBlank(input.code)) errors.code = "กรุณากรอกรหัสวิชา"
  if (isBlank(input.nameTh)) errors.nameTh = "กรุณากรอกชื่อวิชา (ภาษาไทย)"
  if (isBlank(input.nameEn)) errors.nameEn = "กรุณากรอกชื่อวิชา (ภาษาอังกฤษ)"
  const languageError = validateCourseLanguage(input.language)
  if (languageError) errors.language = languageError

  return { valid: Object.keys(errors).length === 0, errors }
}
