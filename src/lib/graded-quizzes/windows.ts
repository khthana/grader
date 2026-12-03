// Sitting Windows (ADR 0014, #136): per (Graded Quiz × Group) open/close
// instants and the Access Code drawn each time a window opens. Groups and
// instants follow the Round Window rules of Quizzes (`group_key ''` =
// ไม่ระบุกลุ่ม, half-open, "now" = the server clock).
import type { Queryable } from "@/lib/db"
import { groupLabel, parseInstant } from "@/lib/quizzes/windows"
import { newAccessCode, sittingState, type SittingState } from "./sitting"
import type { VerifyStatus } from "./repository"
import { canOpenSitting } from "./verify-status"

export interface SittingWindow {
  groupKey: string
  opensAt: Date | null
  closesAt: Date | null
  /** Drawn when the open instant is set or moved; null while the window has none. */
  accessCode: string | null
}

export interface SittingWindowRow {
  groupKey: string
  label: string
  opensAt: string | null
  closesAt: string | null
  state: SittingState
  accessCode: string | null
}

interface WindowDbRow {
  group_key: string
  opens_at: Date | string | null
  closes_at: Date | string | null
  access_code: string | null
}

const date = (v: Date | string | null) => (v === null ? null : new Date(v))
const toWindow = (r: WindowDbRow): SittingWindow => ({
  groupKey: r.group_key,
  opensAt: date(r.opens_at),
  closesAt: date(r.closes_at),
  accessCode: r.access_code,
})

export async function listSittingWindows(db: Queryable, gradedQuizId: number): Promise<SittingWindow[]> {
  const { rows } = await db.query<WindowDbRow>(
    `SELECT group_key, opens_at, closes_at, access_code FROM graded_quiz_windows WHERE graded_quiz_id = $1::int`,
    [gradedQuizId]
  )
  return rows.map(toWindow)
}

/** One Group's window for every Graded Quiz of `quizIds`, by quiz id. */
export async function listGroupSittingWindows(
  db: Queryable,
  quizIds: number[],
  groupKey: string
): Promise<Map<number, SittingWindow>> {
  const byQuiz = new Map<number, SittingWindow>()
  if (quizIds.length === 0) return byQuiz
  const { rows } = await db.query<WindowDbRow & { graded_quiz_id: number }>(
    `SELECT graded_quiz_id, group_key, opens_at, closes_at, access_code FROM graded_quiz_windows
     WHERE graded_quiz_id = ANY($1::int[]) AND group_key = $2`,
    [quizIds, groupKey]
  )
  for (const r of rows) byQuiz.set(r.graded_quiz_id, toWindow(r))
  return byQuiz
}

/** Replace the given windows (delete + insert — no upsert, for pg-mem). */
export async function saveSittingWindows(db: Queryable, gradedQuizId: number, windows: SittingWindow[]) {
  for (const w of windows) {
    // The opening a changed-toolchain start was logged for (#181) stays: it names an
    // `opens_at`, so a moved opening logs again and an unchanged one doesn't.
    const { rows } = await db.query<{ toolchain_logged_for: Date | null }>(
      `DELETE FROM graded_quiz_windows WHERE graded_quiz_id = $1::int AND group_key = $2 RETURNING toolchain_logged_for`,
      [gradedQuizId, w.groupKey]
    )
    await db.query(
      `INSERT INTO graded_quiz_windows (graded_quiz_id, group_key, opens_at, closes_at, access_code, toolchain_logged_for)
       VALUES ($1::int, $2, $3, $4, $5, $6)`,
      [gradedQuizId, w.groupKey, w.opensAt, w.closesAt, w.accessCode, rows[0]?.toolchain_logged_for ?? null]
    )
  }
}

export function sittingWindowGrid(groups: string[], stored: SittingWindow[], now: Date): SittingWindowRow[] {
  const byGroup = new Map(stored.map((w) => [w.groupKey, w]))
  return groups.map((groupKey) => {
    const w = byGroup.get(groupKey) ?? { opensAt: null, closesAt: null, accessCode: null }
    return {
      groupKey,
      label: groupLabel(groupKey),
      opensAt: w.opensAt?.toISOString() ?? null,
      closesAt: w.closesAt?.toISOString() ?? null,
      state: sittingState(w, now),
      accessCode: w.accessCode,
    }
  })
}

/**
 * Merge a staff edit over the stored windows: each change names a `groupKey`
 * and sets `opensAt` / `closesAt` to an ISO instant, "now" or null (omitted
 * keeps it). Setting or moving the open instant — or bringing a closed window
 * back — draws a new Access Code, so last period's code stops working;
 * clearing the open instant clears the code. With `defaultWindowMin` (the
 * Exit Ticket's, `kindRules`, #196) a window is never left open-ended: when
 * the result has an open instant but no close — or the open is set or moved
 * while its close has passed — it closes that many minutes after it actually
 * opens (the later of its open and now). A future close is kept; the order
 * check runs on the result.
 */
export function mergeSittingWindowChanges(
  changes: unknown,
  ctx: { stored: SittingWindow[]; groups: string[]; now: Date; newCode?: () => string; defaultWindowMin?: number | null }
): { ok: true; windows: SittingWindow[] } | { ok: false; error: string } {
  if (!Array.isArray(changes) || changes.length === 0) return { ok: false, error: "ไม่มีช่วงเวลาที่จะบันทึก" }
  const newCode = ctx.newCode ?? (() => newAccessCode())
  /** A fresh code, never the one the window had — the lockout count is kept against it (#137). */
  const draw = (previous: string | null) => {
    let code = newCode()
    while (code === previous) code = newCode()
    return code
  }
  const changed: SittingWindow[] = []
  for (const c of changes) {
    if (typeof c !== "object" || c === null) return { ok: false, error: "ข้อมูลช่วงเวลาไม่ถูกต้อง" }
    const { groupKey, opensAt, closesAt } = c as Record<string, unknown>
    if (typeof groupKey !== "string" || !ctx.groups.includes(groupKey)) {
      return { ok: false, error: "ไม่พบกลุ่มนี้ในรายวิชา" }
    }
    if (changed.some((w) => w.groupKey === groupKey)) return { ok: false, error: `${groupLabel(groupKey)} ซ้ำกัน` }
    const open = parseInstant(opensAt, ctx.now)
    const close = parseInstant(closesAt, ctx.now)
    if (!open || !close) return { ok: false, error: "วันเวลาไม่ถูกต้อง" }

    const base = ctx.stored.find((w) => w.groupKey === groupKey) ?? {
      groupKey,
      opensAt: null,
      closesAt: null,
      accessCode: null,
    }
    const nextOpen = open.keep ? base.opensAt : open.value
    const opensMoved = nextOpen !== null && nextOpen.getTime() !== base.opensAt?.getTime()
    const asked = close.keep ? base.closesAt : close.value
    const nextClose =
      ctx.defaultWindowMin && nextOpen !== null && (asked === null || (opensMoved && asked <= ctx.now))
        ? new Date(Math.max(nextOpen.getTime(), ctx.now.getTime()) + ctx.defaultWindowMin * 60_000)
        : asked
    // A closed window brought back (its close moved later or cleared) is a new period too.
    const reopened =
      sittingState(base, ctx.now) === "closed" && sittingState({ opensAt: nextOpen, closesAt: nextClose }, ctx.now) !== "closed"
    const next: SittingWindow = {
      groupKey,
      opensAt: nextOpen,
      closesAt: nextClose,
      accessCode: nextOpen === null ? null : opensMoved || reopened || !base.accessCode ? draw(base.accessCode) : base.accessCode,
    }
    if (next.opensAt && next.closesAt && next.closesAt <= next.opensAt) {
      return { ok: false, error: `${groupLabel(groupKey)}: เวลาปิดต้องหลังเวลาเปิด` }
    }
    changed.push(next)
  }
  return { ok: true, windows: changed }
}

/**
 * Whether `changed` opens a Sitting period — sets or moves an open instant or
 * brings a closed window back, i.e. draws a new Access Code. Closing, clearing
 * or only moving the close of a running window doesn't. What the Verifier gate
 * (#141) stops on a Version not verified.
 */
export function opensSitting(stored: SittingWindow[], changed: SittingWindow[]): boolean {
  return changed.some(
    (w) => w.accessCode !== null && w.accessCode !== (stored.find((s) => s.groupKey === w.groupKey)?.accessCode ?? null)
  )
}

/**
 * The Verifier gate on a windows change (#141): refused when it opens a Sitting
 * period (`opensSitting`) on a Version that may not open (`canOpenSitting`).
 * Closing a window or changing the time per person is never refused.
 */
export const sittingOpenRefused = (verifyStatus: VerifyStatus, stored: SittingWindow[], changed: SittingWindow[]) =>
  !canOpenSitting(verifyStatus) && opensSitting(stored, changed)
