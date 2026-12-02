import { NextResponse } from "next/server"
import { getDb, withTransaction } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { courseSlugString } from "@/lib/courses/slug"
import { validateCourseOffering } from "@/lib/courses/validation"
import { duplicateCourseOffering } from "@/lib/courses/duplicate"
import { liveIdentity } from "@/lib/labs/recheck"
import { listLabs } from "@/lib/labs/repository"
import { getLabRunner } from "@/lib/labs/runner"

export const POST = courseRoute({ manage: true }, async (request, auth) => {
  const body = (await request.json().catch(() => null)) as
    | { year?: unknown; semester?: unknown }
    | null
  const year = Number(body?.year)
  const semester = Number(body?.semester)

  const { valid, errors } = validateCourseOffering(year, semester)
  if (!valid) {
    return NextResponse.json(
      { error: "ปีหรือภาคการศึกษาปลายทางไม่ถูกต้อง", errors },
      { status: 400 }
    )
  }

  // Asked before the transaction (no HTTP while it holds a connection), and only
  // when there are Labs to copy: a copy passed on this identity skips its Fixtures check.
  const runnerIdentity = (await listLabs(getDb(), auth.course)).length ? await liveIdentity(getLabRunner()) : null
  const result = await withTransaction((tx) =>
    duplicateCourseOffering(tx, auth.course, { year, semester }, auth.user.id, { runnerIdentity })
  )

  if (!result.ok) {
    if (result.reason === "target-exists") {
      return NextResponse.json(
        { error: "มีรายวิชานี้ในภาคการศึกษาปลายทางอยู่แล้ว" },
        { status: 409 }
      )
    }
    return NextResponse.json(
      { error: "ภาคการศึกษาปลายทางต้องต่างจากต้นทาง" },
      { status: 400 }
    )
  }

  return NextResponse.json(
    { course: result.course, slug: courseSlugString(result.course) },
    { status: 201 }
  )
})
