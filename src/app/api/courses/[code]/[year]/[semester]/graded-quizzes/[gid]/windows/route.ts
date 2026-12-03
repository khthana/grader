import { NextResponse } from "next/server"
import { getDb, withTransaction } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import type { CourseKey } from "@/lib/courses/types"
import type { Queryable } from "@/lib/db"
import { safeLog } from "@/lib/logs"
import { OPEN_CLOSE, windowChangeDetail, windowChangeLine } from "@/lib/windows/log-detail"
import { groupLabel, quizGroups } from "@/lib/quizzes/windows"
import { readJsonObject } from "@/lib/quizzes/route-helpers"
import { clampWindowDeadlines } from "@/lib/graded-quizzes/attempt-repository"
import { settleQuiz } from "@/lib/graded-quizzes/grading-repository"
import { setTimeLimitOverride, timePerPerson } from "@/lib/graded-quizzes/repository"
import { findGradedQuizForCourse, gradedQuizNotFound, toolchainChanged } from "@/lib/graded-quizzes/route-helpers"
import { checkToolchainForOpening } from "@/lib/graded-quizzes/toolchain-check"
import { kindRules } from "@/lib/graded-quizzes/kind"
import { listMakeups } from "@/lib/graded-quizzes/makeup-repository"
import { sittingState } from "@/lib/graded-quizzes/sitting"
import { OPEN_ON_CHANGED_WARNING, toolchainState } from "@/lib/graded-quizzes/toolchain"
import { getSeenToolchain } from "@/lib/runner-identity/seen"
import {
  listSittingWindows,
  mergeSittingWindowChanges,
  opensSitting,
  sittingOpenRefused,
  saveSittingWindows,
  sittingWindowGrid,
  type SittingWindow,
} from "@/lib/graded-quizzes/windows"

type Params = { code: string; year: string; semester: string; gid: string }

const MAX_TIME_LIMIT_MIN = 600

/**
 * The grid (state judged at the request's one `now`, Access Codes included) and
 * the time per person; `warning` = opening went ahead on a toolchain worth a word (#179);
 * `toolchainWarning` = a Sitting (Group window or Make-up) is open on a Version verified
 * with another compiler / Valgrind than the last seen one (#181, computed on read — no Verifier call).
 */
async function windowsResponse(db: Queryable, course: CourseKey, gid: string, now: Date, warning: string | null = null) {
  const quiz = await findGradedQuizForCourse(db, course, gid)
  if (!quiz) return gradedQuizNotFound()
  const stored = await listSittingWindows(db, quiz.id)
  const groups = await quizGroups(db, course, stored)
  const grid = sittingWindowGrid(groups, stored, now)
  const changed = toolchainState(quiz.verifyStatus, quiz.toolchain, await getSeenToolchain(db)) === "changed"
  const openOnChanged =
    changed &&
    (grid.some((g) => g.state === "open") || (await listMakeups(db, quiz.id)).some((m) => sittingState(m, now) === "open"))
  return NextResponse.json({
    groups: grid,
    toolchainWarning: openOnChanged ? OPEN_ON_CHANGED_WARNING : null,
    timeLimitMin: timePerPerson(quiz),
    fileTimeLimitMin: quiz.timeLimitMin,
    timeLimitOverrideMin: quiz.timeLimitOverrideMin,
    ...(warning ? { warning } : {}),
  })
}

/** Staff: one row per Group with its window, state and Access Code. */
export const GET = courseRoute<Params>({ staff: true, feature: "graded-quiz" }, async (_req, auth, { gid }) =>
  windowsResponse(getDb(), auth.course, gid, new Date())
)

type TimeLimitChange = { ok: true; value: number | null | undefined } | { ok: false }

function parseTimeLimit(v: unknown): TimeLimitChange {
  if (v === undefined || v === null) return { ok: true, value: v }
  return Number.isInteger(v) && (v as number) > 0 && (v as number) <= MAX_TIME_LIMIT_MIN
    ? { ok: true, value: v as number }
    : { ok: false }
}

/**
 * `{ windows?: [{ groupKey, opensAt?, closesAt? }], timeLimitMin?: number | null }`
 * — instants are ISO, "now" or null (omitted keeps it); setting or moving an
 * open instant draws a new Access Code; a window's close also ends its
 * Group's running attempts there. `timeLimitMin` null = the file's. All or nothing.
 * Opening needs a verified Version (`sittingOpenRefused`, #141) — else 409 —
 * verified on the Verifier's compiler and Valgrind (`toolchain.ts`, #179) — else
 * 409 `reason: "toolchain-changed"` (an Exit Ticket opens with a `warning`, #196);
 * another image, or the Verifier down, opens with a `warning`. An Exit Ticket's
 * open also sets its close (`kindRules#defaultWindowMin`, #196). The 409 for a
 * Version not verified carries its `versionNo` for the link to its verify report.
 */
export const PUT = courseRoute<Params>({ manage: true, feature: "graded-quiz" }, async (req, auth, { gid }) => {
  const db = getDb()
  const now = new Date()
  const quiz = await findGradedQuizForCourse(db, auth.course, gid)
  if (!quiz) return gradedQuizNotFound()

  const body = await readJsonObject(req)
  if (!body || (body.windows === undefined && body.timeLimitMin === undefined)) {
    return NextResponse.json({ error: "ไม่มีสิ่งที่จะบันทึก" }, { status: 400 })
  }
  const timeLimit = parseTimeLimit(body.timeLimitMin)
  if (!timeLimit.ok) {
    return NextResponse.json({ error: `เวลาต่อคนต้องเป็นจำนวนเต็ม 1–${MAX_TIME_LIMIT_MIN} นาที` }, { status: 400 })
  }

  let windows: SittingWindow[] = []
  let stored: SittingWindow[] = []
  let warning: string | null = null
  if (body.windows !== undefined) {
    stored = await listSittingWindows(db, quiz.id)
    const groups = await quizGroups(db, auth.course, stored)
    const merged = mergeSittingWindowChanges(body.windows, {
      stored,
      groups,
      now,
      defaultWindowMin: kindRules(quiz.kind).defaultWindowMin,
    })
    if (!merged.ok) return NextResponse.json({ error: merged.error }, { status: 400 })
    if (sittingOpenRefused(quiz.verifyStatus, stored, merged.windows)) {
      return NextResponse.json(
        {
          error: `Version ${quiz.versionNo} ยัง verify ไม่ผ่าน — เปิดให้ทำไม่ได้`,
          verifyStatus: quiz.verifyStatus,
          versionNo: quiz.versionNo,
        },
        { status: 409 }
      )
    }
    if (opensSitting(stored, merged.windows)) {
      const toolchain = await checkToolchainForOpening(db, quiz, now)
      if (toolchain.refused) return toolchainChanged(toolchain.error)
      warning = toolchain.warning
    }
    windows = merged.windows
  }

  await withTransaction(async (tx) => {
    await saveSittingWindows(tx, quiz.id, windows)
    for (const w of windows) {
      if (w.closesAt) await clampWindowDeadlines(tx, auth.course, quiz.id, w.groupKey, w.closesAt)
    }
    if (timeLimit.value !== undefined) await setTimeLimitOverride(tx, quiz.id, timeLimit.value)
  })
  // A clamped attempt already past its deadline is sealed and graded now.
  await settleQuiz(db, quiz.id, now)

  const limitChanged = timeLimit.value !== undefined && timeLimit.value !== quiz.timeLimitOverrideMin
  const detail = windowChangeDetail(
    windows.map((w) =>
      windowChangeLine(groupLabel(w.groupKey), stored.find((s) => s.groupKey === w.groupKey), w, OPEN_CLOSE)
    ),
    limitChanged ? [`เวลาต่อคน ${timeLimit.value ?? quiz.timeLimitMin} นาที`] : []
  )
  await safeLog(db, {
    actorId: auth.user.id,
    actorEmail: auth.user.email,
    action: "graded-quiz.window",
    targetId: quiz.id,
    detail,
  })
  return windowsResponse(db, auth.course, gid, now, warning)
})
