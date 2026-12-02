import { NextResponse } from "next/server"
import { getDb, withTransaction } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { readJsonObject } from "@/lib/quizzes/route-helpers"
import { listQuizCountedAttempts, startAttemptOnce } from "@/lib/graded-quizzes/attempt-repository"
import { MAX_WRONG_CODES } from "@/lib/graded-quizzes/lockout"
import { recordWrongCode } from "@/lib/graded-quizzes/lockout-repository"
import { resolveSittingFor, sittingForbidden, sittingResponse } from "@/lib/graded-quizzes/attempt-route"
import { timePerPerson } from "@/lib/graded-quizzes/repository"
import { accessCodeMatches, deadlineFor } from "@/lib/graded-quizzes/sitting"
import { drawAttempt, variantUse } from "@/lib/graded-quizzes/randomize"
import { canOpenSitting } from "@/lib/graded-quizzes/verify-status"
import { logStartOnChangedToolchain } from "@/lib/graded-quizzes/toolchain-audit"

type Params = { code: string; year: string; semester: string; gid: string }

/** How much of a wrong code the Attempt Event keeps. */
const TYPED_CODE_MAX = 20

const lockedOut = () =>
  sittingForbidden(`กรอกรหัสผิดครบ ${MAX_WRONG_CODES} ครั้ง — ติดต่อผู้สอนเพื่อปลดล็อก`, "locked", { triesLeft: 0 })

/** Student: the sitting — their window's state, their status and their attempt (Student View). */
export const GET = courseRoute<Params>({ feature: "graded-quiz" }, async (_req, auth, { gid }) => {
  const db = getDb()
  const now = new Date()
  const sitting = await resolveSittingFor(db, auth, gid, now)
  if (sitting instanceof NextResponse) return sitting
  return sittingResponse(db, sitting, now)
})

/**
 * Student: `{ code }` — start the attempt while their window is open; the
 * clock starts now and the deadline is min(now + time per person, window
 * close), and its Variants and orders are drawn now, once (#138). A Student
 * who already started gets the same attempt back — same draw. Each
 * wrong code is counted; the fifth locks them out of this window until staff
 * unlock them (#137) — then even the right code cannot start. A Version
 * whose verify has since failed or gone pending can't be started (#141).
 * Their window is their Make-up Sitting while they have one (#143) — its own
 * code, and each trace gets the Variant fewest counted attempts were given.
 * A start on a Version verified with another compiler / Valgrind still goes
 * ahead; the opening's first such start is logged (#181).
 */
export const POST = courseRoute<Params>({ feature: "graded-quiz" }, async (req, auth, { gid }) => {
  const db = getDb()
  const now = new Date()
  const sitting = await resolveSittingFor(db, auth, gid, now)
  if (sitting instanceof NextResponse) return sitting
  if (sitting.attempt) return sittingResponse(db, sitting, now)

  if (sitting.state !== "open" || !sitting.window) return sittingForbidden("หน้าต่างสอบปิดแล้ว เริ่มทำไม่ได้")
  const { quiz, window } = sitting
  if (!canOpenSitting(quiz.verifyStatus)) {
    return sittingForbidden("ข้อสอบนี้ยังไม่พร้อมให้เริ่มทำ — ติดต่อผู้สอน", "not-verified")
  }
  if (sitting.code.locked) return lockedOut()
  const body = await readJsonObject(req)
  if (!accessCodeMatches(window.accessCode, body?.code)) {
    const tries = await withTransaction((tx) =>
      recordWrongCode(tx, {
        gradedQuizId: quiz.id,
        userId: auth.user.id,
        accessCode: window.accessCode ?? "",
        typed: typeof body?.code === "string" ? body.code.slice(0, TYPED_CODE_MAX) : "",
        at: now,
      })
    )
    if (tries.locked) return lockedOut()
    return sittingForbidden("รหัสเข้าสอบไม่ถูกต้อง", "wrong-code", {
      triesLeft: tries.triesLeft,
    })
  }

  const use =
    sitting.source === "makeup"
      ? variantUse(quiz.content, (await listQuizCountedAttempts(db, quiz.id)).map((a) => a.variantMap))
      : undefined
  const { attempt, started } = await startAttemptOnce(db, {
    gradedQuizId: quiz.id,
    userId: auth.user.id,
    versionId: quiz.versionId,
    startedAt: now,
    deadlineAt: deadlineFor(now, timePerPerson(quiz), window.closesAt),
    draw: drawAttempt(quiz.content, Math.random, { variantUse: use }),
    source: sitting.source,
  })
  if (started) await logStartOnChangedToolchain(db, sitting, auth.user)
  return sittingResponse(db, { ...sitting, attempt }, now, started ? 201 : 200)
})
