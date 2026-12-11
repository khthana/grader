// The Milestone Deduction (#220, CONTEXT "Milestone Deduction"): the share
// taken off one Student's score for one Project Milestone — 0, 10, 20 or 30% —
// decided by their Milestone Check. The one rule: a Milestone with no Check →
// 0% for everyone; while their Sitting (or Make-up) has not closed → waiting
// ("รอ Milestone Check"); half or more → 0%, locked; less than half, or not
// taken → 30%, which staff may lower to 20, 10 or 0% with a reason. Their
// score = (team + own items) × Π(1 − penalty) × (1 − deduction). Pure, client-safe.

/** What staff may lower a 30% deduction to. */
export const LOWERED_PERCENTS = [20, 10, 0] as const
export type LoweredPercent = (typeof LOWERED_PERCENTS)[number]
/** The deduction for less than half, or not taking the Check. */
export const FULL_DEDUCTION = 30

export const isLoweredPercent = (v: unknown): v is LoweredPercent =>
  typeof v === "number" && (LOWERED_PERCENTS as readonly number[]).includes(v)

/** One Student's Milestone Check, as the rule reads it. */
export type CheckOutcome =
  /** The Milestone has no Check tied to it. */
  | { kind: "no-check" }
  /** Their Sitting or Make-up hasn't closed yet, or their attempt isn't graded yet. */
  | { kind: "waiting" }
  /** Their graded attempt. */
  | { kind: "taken"; earned: number; max: number }
  /** Their window closed with no attempt. */
  | { kind: "absent" }

/**
 * One Student's Check from their window and attempt: waiting until their
 * window (their Make-up's while they have one) has closed — none set yet
 * waits too; then their graded attempt, or absent when they have none.
 */
export function checkOutcomeOf(
  windowState: "not-open" | "open" | "closed",
  attempt: { earned: number } | "ungraded" | null,
  max: number
): CheckOutcome {
  if (windowState !== "closed" || attempt === "ungraded") return { kind: "waiting" }
  if (attempt === null) return { kind: "absent" }
  return { kind: "taken", earned: attempt.earned, max }
}

/** Staff's lowering of a 30% deduction. */
export interface DeductionOverride {
  percent: LoweredPercent
  reason: string
}

export type DeductionStatus = "none" | "waiting" | "passed" | "failed"

export interface MilestoneDeduction {
  status: DeductionStatus
  /** Taken off the score; 0 while waiting (the score never waits — it is marked not final). */
  percent: number
  /** Staff may lower it (a failed Check). */
  adjustable: boolean
  /** Staff's reason for a lowered deduction; null otherwise. */
  reason: string | null
  /** Their Check score; null when not taken. */
  check: { earned: number; max: number } | null
}

/** The rule: one Student's deduction from their Check and any override staff set. */
export function milestoneDeduction(outcome: CheckOutcome, override: DeductionOverride | null): MilestoneDeduction {
  switch (outcome.kind) {
    case "no-check":
      return { status: "none", percent: 0, adjustable: false, reason: null, check: null }
    case "waiting":
      return { status: "waiting", percent: 0, adjustable: false, reason: null, check: null }
    case "taken":
      if (outcome.earned * 2 >= outcome.max) {
        const check = { earned: outcome.earned, max: outcome.max }
        return { status: "passed", percent: 0, adjustable: false, reason: null, check }
      }
      return failed(override, { earned: outcome.earned, max: outcome.max })
    case "absent":
      return failed(override, null)
  }
}

function failed(override: DeductionOverride | null, check: MilestoneDeduction["check"]): MilestoneDeduction {
  return {
    status: "failed",
    percent: override?.percent ?? FULL_DEDUCTION,
    adjustable: true,
    reason: override?.reason ?? null,
    check,
  }
}

/** A Milestone with no Check — and every Lab that isn't a Milestone. */
export const NO_DEDUCTION: MilestoneDeduction = milestoneDeduction({ kind: "no-check" }, null)

/** Each Student's deduction for one Lab; a Student not in it (or any Lab that isn't a Milestone) takes nothing off. */
export class Deductions {
  constructor(private readonly byUser: ReadonlyMap<number, MilestoneDeduction> = new Map()) {}
  of(userId: number): MilestoneDeduction {
    return this.byUser.get(userId) ?? NO_DEDUCTION
  }
}

/** The points left after the deduction (2 decimals). */
export const afterDeduction = (points: number, d: Pick<MilestoneDeduction, "percent">): number =>
  Math.round(points * (1 - d.percent / 100) * 100) / 100

/** How the screens name their Check: the score, "ไม่ได้สอบ" for a failed one not taken, else null (Thai). */
export function checkText(d: Pick<MilestoneDeduction, "status" | "check">): string | null {
  if (d.check) return `Milestone Check ${d.check.earned}/${d.check.max}`
  return d.status === "failed" ? "ไม่ได้สอบ Milestone Check" : null
}

/** How the screens name the deduction (Thai). */
export function deductionText(d: Pick<MilestoneDeduction, "status" | "percent" | "reason">): string {
  switch (d.status) {
    case "none":
      return "ไม่มี Milestone Check"
    case "waiting":
      return "รอ Milestone Check"
    case "passed":
      return "ไม่หัก (ผ่าน Milestone Check)"
    case "failed":
      return `หัก ${d.percent}%` + (d.reason ? ` — ${d.reason}` : "")
  }
}
