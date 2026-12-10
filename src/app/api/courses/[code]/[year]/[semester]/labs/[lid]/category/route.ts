import { NextResponse } from "next/server"
import { getDb } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { safeLog } from "@/lib/logs"
import { readJsonObject } from "@/lib/quizzes/route-helpers"
import { setLabCategory } from "@/lib/labs/repository"
import { parseLabCategory, type LabCategory } from "@/lib/labs/category"
import { findLabForCourse, labNotFound } from "@/lib/labs/route-helpers"

type Params = { code: string; year: string; semester: string; lid: string }

const LABEL: Record<LabCategory, string> = { lab: "Lab", project: "งานโปรเจกต์ (Project Milestone)" }

/**
 * Marks the Lab as a Project Milestone (`{ category: "project" }`) or back as a
 * Lab (`"lab"`) — #213: it then counts toward that Category Score. Instructor/Admin.
 */
export const PUT = courseRoute<Params>({ manage: true, feature: "lab" }, async (req, auth, params) => {
  const db = getDb()
  const lab = await findLabForCourse(db, auth.course, params.lid)
  if (!lab) return labNotFound()
  const body = await readJsonObject(req)
  const next = parseLabCategory(body?.category)
  if (!next) return NextResponse.json({ error: "category ต้องเป็น lab หรือ project" }, { status: 400 })
  if (next !== lab.category) {
    await setLabCategory(db, auth.course, lab.id, next)
    await safeLog(db, {
      actorId: auth.user.id,
      actorEmail: auth.user.email,
      action: "lab.update",
      targetId: lab.id,
      detail: `${lab.title}: ${LABEL[lab.category]} → ${LABEL[next]}`,
    })
  }
  return NextResponse.json({ category: next })
})
