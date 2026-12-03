import { NextResponse } from "next/server"
import { getDb, withTransaction } from "@/lib/db"
import type { Queryable } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import type { CourseKey } from "@/lib/courses/types"
import { safeLog } from "@/lib/logs"
import { OPEN_DUE_CLOSE, windowChangeDetail, windowChangeLine } from "@/lib/windows/log-detail"
import { groupLabel, quizGroups } from "@/lib/quizzes/windows"
import { readJsonObject } from "@/lib/quizzes/route-helpers"
import { findLabForCourse, labNotFound } from "@/lib/labs/route-helpers"
import { openRefusedReason } from "@/lib/labs/identity"
import { labOpenRefused, labWindowGrid, listLabWindows, mergeLabWindowChanges, saveLabWindows } from "@/lib/labs/windows"

type Params = { code: string; year: string; semester: string; lid: string }

/** One row per Group (ไม่ระบุกลุ่ม last) with its window and its state at `now`. */
async function windowsResponse(db: Queryable, course: CourseKey, labId: number, now: Date) {
  const stored = await listLabWindows(db, labId)
  return NextResponse.json({ groups: labWindowGrid(await quizGroups(db, course, stored), stored, now) })
}

/** The Lab's windows per Group — Instructor/Admin. */
export const GET = courseRoute<Params>({ manage: true, feature: "lab" }, async (_req, auth, { lid }) => {
  const db = getDb()
  const lab = await findLabForCourse(db, auth.course, lid)
  return lab ? windowsResponse(db, auth.course, lab.id, new Date()) : labNotFound()
})

/**
 * `{ windows: [{ groupKey, opensAt?, dueAt?, closesAt? }] }` — ISO instants,
 * "now" or null (omitted keeps it). All or nothing. Opening a window needs the
 * current Version's Fixtures to have passed (and no failed re-check, #166) — else 409.
 */
export const PUT = courseRoute<Params>({ manage: true, feature: "lab" }, async (req, auth, { lid }) => {
  const db = getDb()
  const now = new Date()
  const lab = await findLabForCourse(db, auth.course, lid)
  if (!lab) return labNotFound()
  const body = await readJsonObject(req)
  if (!body) return NextResponse.json({ error: "ไม่มีช่วงเวลาที่จะบันทึก" }, { status: 400 })

  const stored = await listLabWindows(db, lab.id)
  const groups = await quizGroups(db, auth.course, stored)
  const merged = mergeLabWindowChanges(body.windows, { stored, groups, now })
  if (!merged.ok) return NextResponse.json({ error: merged.error }, { status: 400 })
  if (labOpenRefused(lab, stored, merged.windows, now)) {
    return NextResponse.json(
      {
        error: `${openRefusedReason(lab.recheckStatus)} — เปิดรับงานไม่ได้`,
        fixturesStatus: lab.fixturesStatus,
        recheckStatus: lab.recheckStatus,
      },
      { status: 409 }
    )
  }
  await withTransaction((tx) => saveLabWindows(tx, lab.id, merged.windows))
  await safeLog(db, {
    actorId: auth.user.id,
    actorEmail: auth.user.email,
    action: "lab.window",
    targetId: lab.id,
    detail: windowChangeDetail(
      merged.windows.map((w) =>
        windowChangeLine(groupLabel(w.groupKey), stored.find((x) => x.groupKey === w.groupKey), w, OPEN_DUE_CLOSE)
      )
    ),
  })
  return windowsResponse(db, auth.course, lab.id, now)
})
