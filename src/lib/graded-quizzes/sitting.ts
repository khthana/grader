// Sitting rules (ADR 0014, #136): when a Graded Quiz can be started, when a
// Graded Attempt ends, and whether a save still counts. Pure — `now` is
// injected. An attempt timing out is derived on read, never a scheduled job.
import { randomInt } from "node:crypto"
import { roundWindow, type RoundWindowState, type WindowTimes } from "@/lib/quizzes/round-window"

/** A save that reaches the server this long after the deadline still counts (network latency). */
export const SAVE_GRACE_MS = 10_000

export type SittingState = RoundWindowState
export type SubmitReason = "user" | "timeout" | "instructor"

/** A Sitting Window is half-open, [opensAt, closesAt) — the Round Window rule. */
export const sittingState = (w: WindowTimes, now: Date): SittingState => roundWindow(w, now)

/** The attempt's deadline, set once at start: min(start + time limit, the window's close). */
export function deadlineFor(startedAt: Date, limitMin: number, closesAt: Date | null): Date {
  const byLimit = new Date(startedAt.getTime() + limitMin * 60_000)
  return closesAt && closesAt < byLimit ? closesAt : byLimit
}

/** What the sitting rules need of a Graded Attempt. */
export interface AttemptTimes {
  submittedAt: Date | null
  submitReason: SubmitReason | null
  deadlineAt: Date
}

/** Submitted when the Student (or staff) submitted it, or — derived — once the deadline has passed. */
export function attemptStatus(a: AttemptTimes, now: Date): { submitted: boolean; reason: SubmitReason | null } {
  if (a.submittedAt) return { submitted: true, reason: a.submitReason }
  if (now > a.deadlineAt) return { submitted: true, reason: "timeout" }
  return { submitted: false, reason: null }
}

/** A save counts until the deadline + the grace, unless the attempt was submitted. */
export function canSaveAnswer(a: AttemptTimes, now: Date): boolean {
  return a.submittedAt === null && now.getTime() <= a.deadlineAt.getTime() + SAVE_GRACE_MS
}

/** Has the grace passed with nothing stored? Then the timeout can be written down for good. */
export function isTimedOutForGood(a: AttemptTimes, now: Date): boolean {
  return a.submittedAt === null && now.getTime() > a.deadlineAt.getTime() + SAVE_GRACE_MS
}

/** How a submit at `now` is recorded: the Student's own before the deadline, a timeout at the deadline after it. */
export function submitReasonAt(
  a: AttemptTimes,
  now: Date,
  opts: { clockRanOut?: boolean } = {}
): { reason: SubmitReason; submittedAt: Date } {
  if (now > a.deadlineAt) return { reason: "timeout", submittedAt: a.deadlineAt }
  // The browser's countdown (corrected to the server clock) can land a moment early.
  return { reason: opts.clockRanOut ? "timeout" : "user", submittedAt: now }
}

/** What a Student's list shows: null = not shown yet. */
export type StudentSittingStatus = "open" | "in-progress" | "submitted" | "missed"

export function studentSittingStatus(
  state: SittingState,
  attempt: AttemptTimes | null,
  now: Date
): StudentSittingStatus | null {
  if (attempt) return attemptStatus(attempt, now).submitted ? "submitted" : "in-progress"
  if (state === "open") return "open"
  if (state === "closed") return "missed"
  return null
}

/** A fresh 4-digit Access Code ("0000"–"9999"). */
export function newAccessCode(random: (max: number) => number = randomInt): string {
  return String(random(10_000)).padStart(4, "0")
}

export function accessCodeMatches(stored: string | null, given: unknown): boolean {
  return stored !== null && typeof given === "string" && given.trim() === stored
}
