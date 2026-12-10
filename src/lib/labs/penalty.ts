// Pack Penalties (#214, CONTEXT "Pack Penalty"): whole-score deductions a Lab
// Pack declares — `{ id, label, when, percent }`. The one rule for which apply
// to a checked submission (`appliedPenalties`, read when it is checked and
// kept in its result) and what they leave of its score (`afterPenalties`:
// automatic + staff points × Π(1 − percent), several multiply). Staff cannot
// waive one; a wrong penalty is fixed by a new Lab Version. Pure, client-safe.
import type { LabPack } from "./pack"
import { evalCondition, type StepOutcome } from "./rubric"

export interface PackPenalty {
  id: string
  /** What the Student and the reviewer read (Thai). */
  label: string
  /** A rubric condition (`build.warnings >= 1`). */
  when: string
  /** Taken off the whole score: 0 < percent ≤ 100. */
  percent: number
}

/** A pack's penalties — a pack stored before #214 has none. */
export const packPenalties = (pack: Pick<LabPack, "penalties">): PackPenalty[] => pack.penalties ?? []

/** The penalties a checked result applied — a result checked before #214 has none. */
export const resultPenalties = (result: { penalties?: string[] } | null): string[] => result?.penalties ?? []

/** The ids of the penalties whose condition holds, in pack order. */
export const appliedPenalties = (penalties: PackPenalty[], steps: Record<string, StepOutcome>): string[] =>
  penalties.filter((p) => evalCondition(p.when, steps)).map((p) => p.id)

/** The applied penalties, in pack order (an id the pack no longer has is skipped). */
export const penaltiesApplied = (pack: Pick<LabPack, "penalties">, applied: readonly string[]): PackPenalty[] =>
  packPenalties(pack).filter((p) => applied.includes(p.id))

/** The points left after the applied penalties (2 decimals). */
export function afterPenalties(points: number, pack: Pick<LabPack, "penalties">, applied: readonly string[]): number {
  const factor = penaltiesApplied(pack, applied).reduce((f, p) => f * (1 - p.percent / 100), 1)
  return Math.round(points * factor * 100) / 100
}

/** How the screens and the CSV name an applied penalty (Thai). */
export const penaltyText = (p: Pick<PackPenalty, "label" | "percent">) => `${p.label} (หัก ${p.percent}%)`
