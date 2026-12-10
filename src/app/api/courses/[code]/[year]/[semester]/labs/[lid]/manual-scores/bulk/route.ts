import { NextResponse } from "next/server"
import { currentVersionOf } from "@/lib/labs/repository"
import { getDb, withTransaction } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { safeLog } from "@/lib/logs"
import { readJsonObject } from "@/lib/quizzes/route-helpers"
import { bulkFullScores, canScore, manualItems } from "@/lib/labs/manual"
import { saveManualScores } from "@/lib/labs/manual-repository"
import { versionPack } from "@/lib/labs/review-loader"
import { notChecked, resolveLabForManager } from "@/lib/labs/review-route"
import { labNotFound } from "@/lib/labs/route-helpers"
import { getLabSubmission, type LabSubmissionRecord } from "@/lib/labs/submissions"

type Params = { code: string; year: string; semester: string; lid: string }

const MAX_BULK = 500

/**
 * "ให้คะแนนผู้สอนเต็ม กับที่เลือก" (#162): `{ submissionIds: number[] }` —
 * every manual item of each at its full points, marked bulk, in one
 * transaction. All or nothing: an id not of this Lab → 404, one not checked or
 * not the Student's Counted Lab Submission → 409; a Lab with no manual part → 400. Manager only; logs one `lab.score` saying it was given as a group.
 */
export const POST = courseRoute<Params>({ feature: "lab" }, async (req, auth, { lid }) => {
  const db = getDb()
  const lab = await resolveLabForManager(db, auth, lid)
  if (lab instanceof NextResponse) return lab
  if (manualItems(currentVersionOf(lab).pack).length === 0) {
    return NextResponse.json({ error: "Lab นี้ไม่มีส่วนที่ผู้สอนให้คะแนน" }, { status: 400 })
  }
  const ids = (await readJsonObject(req))?.submissionIds
  if (
    !Array.isArray(ids) ||
    ids.length === 0 ||
    ids.length > MAX_BULK ||
    !ids.every((id) => Number.isInteger(id) && id > 0)
  ) {
    return NextResponse.json({ error: "เลือกงานที่จะให้คะแนนก่อน" }, { status: 400 })
  }

  const records: LabSubmissionRecord[] = []
  // A Team's send is every member's row in the table (#215): scored once.
  for (const id of new Set(ids as number[])) {
    const record = await getLabSubmission(db, lab.id, id)
    if (!record) return labNotFound()
    if (!canScore(record)) return notChecked()
    if (!record.counted) {
      return NextResponse.json({ error: `submission ${id} ไม่ใช่งานล่าสุดของนักศึกษา — ให้คะแนนแบบกลุ่มไม่ได้` }, { status: 409 })
    }
    records.push(record)
  }
  const now = new Date()
  await withTransaction(async (tx) => {
    for (const r of records) {
      await saveManualScores(
        tx,
        r.id,
        { scores: bulkFullScores(versionPack(lab, r.versionId)) },
        { actorId: auth.user.id, now, bulk: true }
      )
    }
  })
  await safeLog(db, {
    actorId: auth.user.id,
    actorEmail: auth.user.email,
    action: "lab.score",
    targetId: lab.id,
    detail: `ให้คะแนนผู้สอนเต็มแบบกลุ่ม ${records.length} งาน (submission ${records.map((r) => r.id).join(", ")})`,
  })
  return NextResponse.json({ scored: records.length })
})
