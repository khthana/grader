import { NextResponse } from "next/server"
import type { Queryable } from "@/lib/db"
import type { CourseKey } from "@/lib/courses/types"
import { parseId } from "@/lib/quizzes/route-helpers"
import type { GradedQuizImportError } from "./import"
import { getGradedQuizForCourse } from "./repository"

export const gradedQuizNotFound = () => NextResponse.json({ error: "Not found" }, { status: 404 })

/** Opening a Sitting Window or Make-up on a Version verified with another compiler / Valgrind (#179). */
export const toolchainChanged = (error: string) =>
  NextResponse.json({ error, reason: "toolchain-changed" }, { status: 409 })

/** The Graded Quiz named by the `gid` route param, if it is this course's. */
export async function findGradedQuizForCourse(db: Queryable, course: CourseKey, gid: string) {
  const id = parseId(gid)
  return id === null ? null : getGradedQuizForCourse(db, course, id)
}

/** The 400 for a failed import — every problem with its path, for the import page. */
export function gradedImportErrorResponse(errors: GradedQuizImportError[]): NextResponse {
  return NextResponse.json({ error: "นำเข้าไม่สำเร็จ", errors }, { status: 400 })
}

/** A body's optional Week label: absent → undefined, null, or an integer id. */
export function parseWeekId(value: unknown): { ok: true; weekId: number | null | undefined } | { ok: false } {
  if (value === undefined || value === null) return { ok: true, weekId: value as undefined | null }
  return Number.isInteger(value) ? { ok: true, weekId: value as number } : { ok: false }
}

export const badWeekResponse = () => NextResponse.json({ error: "สัปดาห์ไม่ถูกต้อง" }, { status: 400 })
