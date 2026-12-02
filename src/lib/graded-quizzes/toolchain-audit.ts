// A scheduled Sitting opening on a changed toolchain (#181, ADR 0015 note
// 2026-12-02): it still opens and Students still start, but the first start of
// each opening on a `passed` Version verified with another compiler / Valgrind
// than the Last Seen Runner Identity is logged once. Only a Student's start
// calls this — a staff page never writes it.
import type { Queryable } from "@/lib/db"
import { safeLog } from "@/lib/logs"
import { groupLabel } from "@/lib/quizzes/windows"
import { getSeenToolchain } from "@/lib/runner-identity/seen"
import type { StudentSitting } from "./student-access"
import { toolchainChangeDetail, toolchainState } from "./toolchain"

/** Who wrote the log: no person — the system noticed. */
export const SYSTEM_ACTOR = "ระบบ"

/**
 * Claim the opening for the log: the Sitting Window (or the Make-up) row stores
 * the `opens_at` it was logged for, set only when it holds another — so starts at
 * the same moment log once (the second UPDATE re-reads the row after the first
 * commits), and a window opening again logs again. Compared column to column, so
 * no precision is lost through a JS Date.
 */
async function claimOpening(db: Queryable, sitting: StudentSitting, userId: number): Promise<boolean> {
  const set = `SET toolchain_logged_for = opens_at`
  const unlogged = `opens_at IS NOT NULL AND (toolchain_logged_for IS NULL OR toolchain_logged_for <> opens_at)`
  const { rows } =
    sitting.source === "makeup"
      ? await db.query(
          `UPDATE graded_quiz_makeups ${set}
           WHERE graded_quiz_id = $1::int AND user_id = $2::int AND ${unlogged} RETURNING user_id`,
          [sitting.quiz.id, userId]
        )
      : await db.query(
          `UPDATE graded_quiz_windows ${set}
           WHERE graded_quiz_id = $1::int AND group_key = $2 AND ${unlogged} RETURNING group_key`,
          [sitting.quiz.id, sitting.groupKey]
        )
  return rows.length > 0
}

/** After a Student's start: log it when it is the opening's first on a changed toolchain. */
export async function logStartOnChangedToolchain(
  db: Queryable,
  sitting: StudentSitting,
  student: { id: number; email: string }
): Promise<void> {
  const { quiz } = sitting
  const seen = await getSeenToolchain(db)
  if (!seen || !quiz.toolchain || toolchainState(quiz.verifyStatus, quiz.toolchain, seen) !== "changed") return
  if (!(await claimOpening(db, sitting, student.id))) return
  const where = sitting.source === "makeup" ? `สอบย้อนหลังของ ${student.email}` : `กลุ่ม ${groupLabel(sitting.groupKey)}`
  await safeLog(db, {
    actorId: null,
    actorEmail: SYSTEM_ACTOR,
    action: "graded-quiz.window",
    targetId: quiz.id,
    detail: `${quiz.title}: ${where} เปิดสอบบนเครื่องมือที่ต่างจากตอน verify (${toolchainChangeDetail(quiz.toolchain, seen)})`,
  })
}
