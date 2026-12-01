// Per-Student exceptions of a Graded Quiz (ADR 0014, #143): staff **extend** an
// attempt (move its deadline — same attempt, same answers), **void** it (kept
// for the record, not counted) or give a Student with no counted attempt a
// **Make-up Sitting** (their own window and Access Code, replacing their
// Group's). The one rule for what each takes and does. Pure, but server-only
// (Access Codes are drawn with node:crypto).
import { parseInstant } from "@/lib/quizzes/windows"
import { newAccessCode, sittingState, type AttemptTimes } from "./sitting"
import type { SittingWindow } from "./windows"
import type { GradedAnswer } from "./answers"
import { canonicalJson } from "./shape"

export const MAX_EXTEND_MIN = 600
export const MAX_VOID_REASON_CHARS = 500
export const MAX_MAKEUP_REASON_CHARS = 500

const body = (b: unknown) => (b && typeof b === "object" ? (b as Record<string, unknown>) : null)

/** `{ minutes }` — whole minutes 1 … MAX_EXTEND_MIN, else null. */
export function parseExtendMinutes(input: unknown): number | null {
  const m = body(input)?.minutes
  return Number.isInteger(m) && (m as number) >= 1 && (m as number) <= MAX_EXTEND_MIN ? (m as number) : null
}

/** The new deadline: `minutes` more than the deadline — counted from now once it has passed. */
export function extendedDeadline(deadlineAt: Date, minutes: number, now: Date): Date {
  return new Date(Math.max(deadlineAt.getTime(), now.getTime()) + minutes * 60_000)
}

/**
 * Why this attempt can't be extended, or null. A running or timed-out attempt
 * can (a timed-out one is reopened); one the Student or staff submitted can't,
 * nor any once results are released (the Student may have seen the key).
 */
export function extendRefusal(a: AttemptTimes, quiz: { released: boolean } = { released: false }): string | null {
  if (quiz.released) return "ประกาศผลแล้ว — ยกเลิกประกาศผลก่อนจึงต่อเวลาได้"
  if (a.submittedAt === null || a.submitReason === "timeout") return null
  return a.submitReason === "user" ? "นักศึกษาส่งเองแล้ว — ต่อเวลาไม่ได้" : "attempt นี้ถูกส่งแล้ว — ต่อเวลาไม่ได้"
}

/**
 * Extend (#149): a reopened attempt is graded again when it ends — staff's
 * review / override of a question stands only while its answer is still the
 * one it was scored from (`graded`). Spaces around a text (or a blank) don't
 * change an answer, and a text typed then erased is still unanswered; any
 * other change is scored afresh.
 */
export function keepsStaffScore(graded: GradedAnswer | null | undefined, now: GradedAnswer | null | undefined): boolean {
  return canonicalJson(normalizedAnswer(graded)) === canonicalJson(normalizedAnswer(now))
}

function normalizedAnswer(a: GradedAnswer | null | undefined): GradedAnswer | null {
  if (a === null || a === undefined) return null
  if (typeof a === "string") return a.trim() === "" ? null : a.trim()
  const blanks = Object.entries(a)
    .map(([id, v]) => [id, v.trim()] as const)
    .filter(([, v]) => v !== "")
  return blanks.length === 0 ? null : Object.fromEntries(blanks)
}

/** `{ reason }` — required, trimmed, at most MAX_VOID_REASON_CHARS. */
export function parseVoidReason(input: unknown): { ok: true; reason: string } | { ok: false; error: string } {
  const r = body(input)?.reason
  if (typeof r !== "string" || r.trim() === "") return { ok: false, error: "ใส่เหตุผลที่ยกเลิก attempt" }
  if (r.trim().length > MAX_VOID_REASON_CHARS) return { ok: false, error: `เหตุผลยาวเกิน ${MAX_VOID_REASON_CHARS} ตัวอักษร` }
  return { ok: true, reason: r.trim() }
}

/** A Student's Make-up Sitting. */
/** Which window an attempt was started in — its Group's or a Make-up. */
export type AttemptSource = "window" | "makeup"

export interface Makeup {
  opensAt: Date
  closesAt: Date
  accessCode: string
  reason: string
}

/**
 * Merge a staff grant/edit `{ opensAt?, closesAt?, reason? }` (instants ISO or
 * "now"; omitted keeps the stored one) over the stored Make-up. A Make-up
 * always has both instants and a reason. Its Access Code is drawn like a
 * Sitting Window's: anew when the open instant is set or moved or a closed one
 * comes back — never the code it had (the lockout count is kept against it).
 */
export function mergeMakeup(
  input: unknown,
  ctx: { stored: Makeup | null; now: Date; newCode?: () => string }
): { ok: true; makeup: Makeup } | { ok: false; error: string } {
  const b = body(input)
  if (!b) return { ok: false, error: "ข้อมูลไม่ถูกต้อง" }
  const open = parseInstant(b.opensAt, ctx.now)
  const close = parseInstant(b.closesAt, ctx.now)
  if (!open || !close) return { ok: false, error: "วันเวลาไม่ถูกต้อง" }
  const opensAt = open.keep ? (ctx.stored?.opensAt ?? null) : open.value
  const closesAt = close.keep ? (ctx.stored?.closesAt ?? null) : close.value
  if (!opensAt || !closesAt) return { ok: false, error: "ระบุทั้งเวลาเปิดและเวลาปิดของการสอบย้อนหลัง" }
  if (closesAt <= opensAt) return { ok: false, error: "เวลาปิดต้องหลังเวลาเปิด" }

  if (b.reason !== undefined && typeof b.reason !== "string") return { ok: false, error: "เหตุผลต้องเป็นข้อความ" }
  const reason = typeof b.reason === "string" ? b.reason.trim() : (ctx.stored?.reason ?? "")
  if (reason === "") return { ok: false, error: "ใส่เหตุผลที่ให้สอบย้อนหลัง" }
  if (reason.length > MAX_MAKEUP_REASON_CHARS) return { ok: false, error: `เหตุผลยาวเกิน ${MAX_MAKEUP_REASON_CHARS} ตัวอักษร` }

  const stored = ctx.stored
  const opensMoved = !stored || stored.opensAt.getTime() !== opensAt.getTime()
  const reopened = !!stored && sittingState(stored, ctx.now) === "closed" && sittingState({ opensAt, closesAt }, ctx.now) !== "closed"
  let accessCode = stored?.accessCode ?? ""
  if (opensMoved || reopened) {
    const draw = ctx.newCode ?? (() => newAccessCode())
    do accessCode = draw()
    while (accessCode === stored?.accessCode)
  }
  return { ok: true, makeup: { opensAt, closesAt, accessCode, reason } }
}

/** The window a Student sits in: their Make-up while they have one, else their Group's. */
export function sittingWindowFor(
  groupKey: string,
  groupWindow: SittingWindow | null,
  makeup: Makeup | null
): { source: AttemptSource; window: SittingWindow | null } {
  if (!makeup) return { source: "window", window: groupWindow }
  return {
    source: "makeup",
    window: { groupKey, opensAt: makeup.opensAt, closesAt: makeup.closesAt, accessCode: makeup.accessCode },
  }
}
