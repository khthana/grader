import type { Queryable } from "@/lib/db"
import type { CourseKey } from "@/lib/courses/types"
import { createEnrollment, findEnrollment, updateEnrollment } from "./repository"
import { getCourseByKey } from "@/lib/courses/repository"
import {
  createUser,
  findUserByIdCode,
  getUserById,
  assignRole,
} from "@/lib/users/repository"
import { nameMismatch as compareNames, type NameMismatch } from "./name-mismatch"

export interface EnrollInput {
  idCode: string
  titleTh?: string | null
  firstNameTh: string
  lastNameTh: string
  email?: string | null
  studyGroup?: string | null
  program?: string | null
}

export type EnrollResult =
  | { ok: true; created: boolean; userId: number; nameMismatch: NameMismatch | null }
  // Already enrolled: nothing is created. `groupFilled` — the row carried a study
  // group different from the enrollment's, and the enrollment took it (a
  // re-import of the registrar file brings every group up to date).
  | { ok: false; reason: "duplicate"; groupFilled: boolean }

function blank(value: string | null | undefined): boolean {
  return !value || value.trim() === ""
}

export async function enrollStudent(
  db: Queryable,
  courseKey: CourseKey,
  input: EnrollInput
): Promise<EnrollResult> {
  const course = await getCourseByKey(db, courseKey)

  const existing = await findUserByIdCode(db, input.idCode)
  let userId: number
  let created: boolean
  let mismatch: NameMismatch | null = null

  if (existing) {
    const enrolled = await findEnrollment(db, courseKey, existing.id)
    if (enrolled) {
      const group = input.studyGroup?.trim()
      if (group && group !== (enrolled.studyGroup ?? "").trim()) {
        await updateEnrollment(db, courseKey, existing.id, {
          studyGroup: group,
          program: enrolled.program,
        })
        return { ok: false, reason: "duplicate", groupFilled: true }
      }
      return { ok: false, reason: "duplicate", groupFilled: false }
    }
    userId = existing.id
    created = false
    // The stored name stays; a different one in the row is only reported.
    const detail = await getUserById(db, existing.id)
    if (detail) mismatch = compareNames(detail, input)
  } else {
    const email = blank(input.email)
      ? `${input.idCode.trim()}@kmitl.ac.th`
      : input.email!.trim()
    const name = `${input.firstNameTh.trim()} ${input.lastNameTh.trim()}`.trim()
    const user = await createUser(db, {
      email,
      name,
      idCode: input.idCode.trim(),
      titleTh: input.titleTh ?? null,
      firstNameTh: input.firstNameTh.trim(),
      lastNameTh: input.lastNameTh.trim(),
    })
    userId = user.id
    created = true
  }

  await assignRole(db, userId, "Student")

  const program = blank(input.program) ? course?.program ?? null : input.program!.trim()
  await createEnrollment(db, {
    courseCode: courseKey.code,
    courseYear: courseKey.year,
    courseSemester: courseKey.semester,
    userId,
    studyGroup: input.studyGroup ?? null,
    program,
  })

  return { ok: true, created, userId, nameMismatch: mismatch }
}
