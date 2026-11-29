import { NextResponse } from "next/server"
import { getDb } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { getStudentAssignments } from "@/lib/assignments/repository"

export const GET = courseRoute({ feature: "programming" }, async (_request, auth) => {
  const assignments = await getStudentAssignments(getDb(), auth.course, auth.user.id, {
    releasedOnly: !auth.staff,
  })
  return NextResponse.json({ assignments })
})
