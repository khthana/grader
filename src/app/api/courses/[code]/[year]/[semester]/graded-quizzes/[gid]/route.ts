import { NextResponse } from "next/server"
import { getDb, withTransaction } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { safeLog } from "@/lib/logs"
import { kindRules } from "@/lib/graded-quizzes/kind"
import { parseGradedQuizImport } from "@/lib/graded-quizzes/import"
import {
  addGradedQuizVersion,
  deleteGradedQuiz,
  getGradedQuizForCourse,
  setGradedQuizWeek,
} from "@/lib/graded-quizzes/repository"
import {
  badWeekResponse,
  findGradedQuizForCourse,
  gradedImportErrorResponse,
  gradedQuizNotFound as notFound,
  parseWeekId,
} from "@/lib/graded-quizzes/route-helpers"
import { resolveSittingFor, sittingResponse } from "@/lib/graded-quizzes/attempt-route"
import { checkQuizWeek, readJsonObject } from "@/lib/quizzes/route-helpers"
import { verifyAndRemember } from "@/lib/graded-quizzes/toolchain-check"
import { isGradedQuizLocked } from "@/lib/graded-quizzes/attempt-repository"
import { regradeQuiz, type RegradeReport } from "@/lib/graded-quizzes/grading-repository"
import { gradingNeedsVerify, sameShape } from "@/lib/graded-quizzes/shape"
import { canOpenSitting } from "@/lib/graded-quizzes/verify-status"

type Params = { code: string; year: string; semester: string; gid: string }

/**
 * Staff: the whole Graded Quiz — the current Version's file, answers included.
 * A Student: their sitting as `GET …/attempt` gives it (404 until their window opens).
 */
export const GET = courseRoute<Params>({ feature: "graded-quiz" }, async (_req, auth, { gid }) => {
  const db = getDb()
  if (!auth.staff) {
    const now = new Date()
    const sitting = await resolveSittingFor(db, auth, gid, now)
    return sitting instanceof NextResponse ? sitting : sittingResponse(db, sitting, now)
  }
  const gradedQuiz = await findGradedQuizForCourse(db, auth.course, gid)
  if (!gradedQuiz) return notFound()
  return NextResponse.json({ gradedQuiz })
})

/**
 * `{ data?, weekId? }` — re-import the file as the next Version (the quiz
 * follows the file's title, description and time limit) and/or set the Week
 * label (omitted keeps it). The file must keep the quiz's `key`.
 *
 * Once **locked** (any attempt, voided too — #144) the file may change only
 * grading: a shape change is 409 with each question it changes
 * (`shape.ts#sameShape`); a change touching `expected` / `verify` must pass
 * the Verifier again or nothing is saved (422 with the report); otherwise the
 * new Version keeps the current one's report. Saving it regrades every
 * counted attempt in the same transaction (`regradeQuiz`) and logs both.
 */
export const PUT = courseRoute<Params>({ manage: true, feature: "graded-quiz" }, async (req, auth, { gid }) => {
  const db = getDb()
  const existing = await findGradedQuizForCourse(db, auth.course, gid)
  if (!existing) return notFound()

  const body = await readJsonObject(req)
  if (!body) return NextResponse.json({ error: "Invalid body" }, { status: 400 })

  const week = parseWeekId(body.weekId)
  if (!week.ok) return badWeekResponse()
  const weekId = week.weekId === undefined ? existing.weekId : week.weekId
  const weekError = await checkQuizWeek(db, auth.course, weekId)
  if (weekError) return weekError

  let detail = "week"
  let regrade: RegradeReport | null = null
  if (body.data !== undefined) {
    const parsed = parseGradedQuizImport(body.data, auth.course)
    if (!parsed.ok) return gradedImportErrorResponse(parsed.errors)
    if (parsed.quiz.key !== existing.key) {
      return gradedImportErrorResponse([
        { path: "key", message: `key ต้องเป็น "${existing.key}" เหมือนเดิม (ไฟล์นี้คือ "${parsed.quiz.key}")` },
      ])
    }
    // The kind is fixed at first import (#194): changing it would move scores in or out of the Gradebook.
    if (parsed.quiz.kind !== existing.kind) {
      return gradedImportErrorResponse([
        {
          path: "kind",
          message: `รายการนี้เป็น ${kindRules(existing.kind).label} เปลี่ยน kind ไม่ได้ — ให้นำเข้าเป็นรายการใหม่ด้วย key ใหม่`,
        },
      ])
    }
    const locked = await isGradedQuizLocked(db, existing.id)
    if (locked) {
      const changes = sameShape(existing.content, parsed.quiz)
      if (changes.length > 0) {
        return NextResponse.json(
          {
            error: "มีนักศึกษาเริ่มทำแล้ว — แก้ได้เฉพาะส่วนที่ใช้ตรวจ ข้อต่อไปนี้เปลี่ยนโครง",
            errors: changes.map((c) => ({ path: c.path, message: c.message })),
          },
          { status: 409 }
        )
      }
    }
    // A locked quiz keeps its report unless the programs changed — or it never passed (then it is verified now).
    const mustVerify =
      !locked ||
      gradingNeedsVerify(existing.content, parsed.quiz) ||
      !canOpenSitting(existing.verifyStatus)
    const verification = mustVerify || !existing.verifyReport ? await verifyAndRemember(db, parsed.quiz) : existing.verifyReport
    if (locked && !canOpenSitting(verification.status)) {
      return NextResponse.json(
        {
          error: "verify ไม่ผ่าน — ไม่บันทึก Version ใหม่ (ไม่ regrade ด้วยเฉลยที่ยังไม่ยืนยัน)",
          errors: [{ path: "", message: verification.message ?? `สถานะ verify: ${verification.status}` }],
          verification,
        },
        { status: 422 }
      )
    }
    const now = new Date()
    const saved = await withTransaction(async (tx) => {
      // A Student may have started since the check above: then the lock's rules apply after all.
      const lockedNow = locked || (await isGradedQuizLocked(tx, existing.id))
      if (lockedNow && !locked && (sameShape(existing.content, parsed.quiz).length > 0 || !canOpenSitting(verification.status))) {
        return null
      }
      const version = await addGradedQuizVersion(tx, existing.id, { weekId, content: parsed.quiz, createdBy: auth.user.id, verification })
      const report = lockedNow ? await regradeQuiz(tx, existing.id, { id: version.versionId, content: parsed.quiz }, auth.user.id, now) : null
      return { ...version, report }
    })
    if (!saved) {
      return NextResponse.json({ error: "มีนักศึกษาเพิ่งเริ่มทำ — ลองนำเข้าอีกครั้ง", errors: [] }, { status: 409 })
    }
    detail = `version ${saved.versionNo}`
    regrade = saved.report
    if (regrade) {
      await safeLog(db, {
        actorId: auth.user.id,
        actorEmail: auth.user.email,
        action: "graded-quiz.update",
        targetId: existing.id,
        detail: regradeDetail(saved.versionNo, regrade),
      })
    }
  } else {
    await setGradedQuizWeek(db, existing.id, weekId)
  }

  await safeLog(db, {
    actorId: auth.user.id,
    actorEmail: auth.user.email,
    action: "graded-quiz.update",
    targetId: existing.id,
    detail,
  })
  return NextResponse.json({ gradedQuiz: await getGradedQuizForCourse(db, auth.course, existing.id), regrade })
})

/** The regrade's log line: how many attempts, and each score that changed. */
function regradeDetail(versionNo: number, r: RegradeReport): string {
  const head = `regrade version ${versionNo}: ${r.attempts} attempt, เปลี่ยน ${r.changes.length} คะแนน`
  if (r.changes.length === 0) return head
  const shown = r.changes.slice(0, 20).map((c) => `${c.questionId} attempt ${c.attemptId} ${c.from ?? "-"}→${c.to ?? "-"}`)
  return `${head} (${shown.join(", ")}${r.changes.length > 20 ? ", …" : ""})`
}

export const DELETE = courseRoute<Params>({ manage: true, feature: "graded-quiz" }, async (_req, auth, { gid }) => {
  const db = getDb()
  const existing = await findGradedQuizForCourse(db, auth.course, gid)
  if (!existing) return notFound()

  await deleteGradedQuiz(db, existing.id)
  await safeLog(db, {
    actorId: auth.user.id,
    actorEmail: auth.user.email,
    action: "graded-quiz.delete",
    targetId: existing.id,
    detail: existing.title,
  })
  return NextResponse.json({ ok: true })
})
