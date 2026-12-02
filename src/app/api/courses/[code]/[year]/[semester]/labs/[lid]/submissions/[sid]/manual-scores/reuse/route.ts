import { NextResponse } from "next/server"
import { getDb, withTransaction } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { safeLog } from "@/lib/logs"
import { canScore, manualItems } from "@/lib/labs/manual"
import { listManualReviews, saveManualScores } from "@/lib/labs/manual-repository"
import { loadStudentReview } from "@/lib/labs/review-loader"
import { labNotFound } from "@/lib/labs/route-helpers"
import { notChecked, resolveSubmissionForManager, scoreDetail, studentLogName } from "@/lib/labs/review-route"

type Params = { code: string; year: string; semester: string; lid: string; sid: string }

/**
 * "ใช้คะแนนเดิม" (#162): copies the manual points + comment of the Student's
 * latest earlier scored submission onto this one — only when both read the
 * same (hints + tail comment, `manual.ts#canReuseScores`), else 409. Items the
 * current rubric no longer has are left out. Manager only; logs `lab.score`.
 */
export const POST = courseRoute<Params>({ feature: "lab" }, async (_req, auth, params) => {
  const db = getDb()
  const found = await resolveSubmissionForManager(db, auth, params)
  if (found instanceof NextResponse) return found
  const { lab, record, pack } = found
  if (!canScore(record)) return notChecked()
  const review = await loadStudentReview(db, auth.course, lab, record.userId, record.id)
  if (!review) return labNotFound() // no longer on the roster
  const earlier = review.earlier
  if (!earlier?.canReuse) {
    return NextResponse.json(
      { error: "ใช้คะแนนเดิมไม่ได้ — hint หรือคอมเมนต์ท้ายไฟล์ต่างจากงานที่ตรวจแล้ว" },
      { status: 409 }
    )
  }
  const items = manualItems(pack)
  const scores = Object.fromEntries(
    items.filter((i) => i.id in earlier.scores).map((i) => [i.id, Math.min(earlier.scores[i.id], i.points)])
  )
  await withTransaction((tx) =>
    saveManualScores(tx, record.id, { scores, comment: earlier.comment }, { actorId: auth.user.id, now: new Date() })
  )
  await safeLog(db, {
    actorId: auth.user.id,
    actorEmail: auth.user.email,
    action: "lab.score",
    targetId: lab.id,
    detail: `ใช้คะแนนเดิม ${await studentLogName(db, record.userId)} (submission ${earlier.id} → ${record.id}): ${scoreDetail(items, scores)}`,
  })
  return NextResponse.json({ manual: (await listManualReviews(db, [record.id])).get(record.id) })
})
