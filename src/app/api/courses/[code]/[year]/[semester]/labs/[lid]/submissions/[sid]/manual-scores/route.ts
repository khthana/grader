import { NextResponse } from "next/server"
import { getDb, withTransaction } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { safeLog } from "@/lib/logs"
import { readJsonObject } from "@/lib/quizzes/route-helpers"
import { canScore, manualItems, parseManualScores } from "@/lib/labs/manual"
import { listManualReviews, saveManualScores } from "@/lib/labs/manual-repository"
import { notChecked, resolveSubmissionForManager, scoreDetail, studentLogName } from "@/lib/labs/review-route"

type Params = { code: string; year: string; semester: string; lid: string; sid: string }

/**
 * Lab Manual Scores for one submission (#162): `{ scores: { [rubricId]: points }, comment? }`
 * — the items sent are set (0 … that item's manual points), the others keep
 * theirs; stamped with who and when; logs `lab.score`. Only on a checked
 * submission (409). Manager only. 200 = the submission's manual review.
 */
export const PUT = courseRoute<Params>({ feature: "lab" }, async (req, auth, params) => {
  const db = getDb()
  const found = await resolveSubmissionForManager(db, auth, params)
  if (found instanceof NextResponse) return found
  const { lab, record, pack } = found
  const parsed = parseManualScores(pack, await readJsonObject(req))
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
  if (!canScore(record)) return notChecked()

  await withTransaction((tx) =>
    saveManualScores(tx, record.id, { scores: parsed.scores, comment: parsed.comment }, { actorId: auth.user.id, now: new Date() })
  )
  const detail = scoreDetail(manualItems(pack), parsed.scores)
  await safeLog(db, {
    actorId: auth.user.id,
    actorEmail: auth.user.email,
    action: "lab.score",
    targetId: lab.id,
    detail:
      `ตรวจ ${await studentLogName(db, record.userId)} (submission ${record.id})` +
      (detail ? `: ${detail}` : "") +
      (parsed.comment !== undefined ? " + คอมเมนต์" : ""),
  })
  return NextResponse.json({ manual: (await listManualReviews(db, [record.id])).get(record.id) })
})
