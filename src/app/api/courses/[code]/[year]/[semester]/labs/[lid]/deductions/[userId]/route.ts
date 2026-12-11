import { NextResponse } from "next/server"
import { getDb, type Queryable } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { listLiveRoster } from "@/lib/graded-quizzes/live"
import { safeLog } from "@/lib/logs"
import { parseId, readJsonObject } from "@/lib/quizzes/route-helpers"
import type { LabAuth } from "@/lib/labs/route-helpers"
import { resolveLabForManager } from "@/lib/labs/review-route"
import { milestoneDeductions } from "@/lib/labs/review-loader"
import { clearDeductionOverride, saveDeductionOverride } from "@/lib/labs/deduction-loader"
import { deductionText, FULL_DEDUCTION, isLoweredPercent, type MilestoneDeduction } from "@/lib/labs/deduction"

type Params = { code: string; year: string; semester: string; lid: string; userId: string }

/** The Milestone, the Student on its roster and their deduction now — or the response to send. */
async function resolve(db: Queryable, auth: LabAuth, params: Params) {
  const lab = await resolveLabForManager(db, auth, params.lid)
  if (lab instanceof NextResponse) return lab
  const userId = parseId(params.userId)
  const student = userId === null ? null : (await listLiveRoster(db, auth.course)).find((s) => s.userId === userId)
  if (!student) return NextResponse.json({ error: "ไม่พบนักศึกษาคนนี้ในรายวิชา" }, { status: 404 })
  const deductions = await milestoneDeductions(db, auth.course, lab, { userId: student.userId })
  if (!deductions) return NextResponse.json({ error: "Lab นี้ไม่ใช่ Milestone ของโปรเจกต์" }, { status: 400 })
  return { lab, student, deduction: deductions.of(student.userId) }
}

// Only a failed Check's 30% may be lowered: a passed one is locked at 0%, a
// waiting one isn't decided yet, a Milestone with no Check takes nothing off.
const notAdjustable = (d: MilestoneDeduction) =>
  NextResponse.json({ error: `ปรับส่วนลดไม่ได้ — ${deductionText(d)}` }, { status: 409 })

const respond = async (db: Queryable, auth: LabAuth, params: Params) => {
  const found = await resolve(db, auth, params)
  return found instanceof NextResponse ? found : NextResponse.json({ deduction: found.deduction })
}

/**
 * Lower one Student's 30% Milestone Deduction (#220): `{ percent: 20 | 10 | 0,
 * reason }` — the reason is required. Logged.
 */
export const PUT = courseRoute<Params>({ feature: "lab" }, async (req, auth, params) => {
  const db = getDb()
  const found = await resolve(db, auth, params)
  if (found instanceof NextResponse) return found
  const { lab, student, deduction } = found
  if (!deduction.adjustable) return notAdjustable(deduction)
  const body = await readJsonObject(req)
  const reason = typeof body?.reason === "string" ? body.reason.trim() : ""
  if (!body || !isLoweredPercent(body.percent)) {
    return NextResponse.json({ error: "ส่วนลดต้องเป็น 20, 10 หรือ 0%" }, { status: 400 })
  }
  if (!reason) return NextResponse.json({ error: "ต้องระบุเหตุผล" }, { status: 400 })
  await saveDeductionOverride(lab.id, student.userId, { percent: body.percent, reason }, auth.user.id)
  await safeLog(db, {
    actorId: auth.user.id,
    actorEmail: auth.user.email,
    action: "lab.deduction",
    targetId: lab.id,
    detail: `${student.idCode ?? student.name}: หัก ${deduction.percent}% → ${body.percent}% เหตุผล: ${reason}`,
  })
  return respond(db, auth, params)
})

/** Back to the rule's 30%. Logged. */
export const DELETE = courseRoute<Params>({ feature: "lab" }, async (_req, auth, params) => {
  const db = getDb()
  const found = await resolve(db, auth, params)
  if (found instanceof NextResponse) return found
  const { lab, student, deduction } = found
  if (!deduction.adjustable) return notAdjustable(deduction)
  if (deduction.percent !== FULL_DEDUCTION) {
    await clearDeductionOverride(db, lab.id, student.userId)
    await safeLog(db, {
      actorId: auth.user.id,
      actorEmail: auth.user.email,
      action: "lab.deduction",
      targetId: lab.id,
      detail: `${student.idCode ?? student.name}: หัก ${deduction.percent}% → ${FULL_DEDUCTION}% (ยกเลิกการปรับ)`,
    })
  }
  return respond(db, auth, params)
})
