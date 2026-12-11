// The Lab section of the Gradebook and Scorebook (#163, SPEC_Lab_Grader §8): one
// column per released Lab — the Student's Counted Lab Submission's automatic
// plus manual points — and the Lab Category Score over them, by the same
// `categoryScore` rule as Graded Quizzes. An unreleased Lab is never part of it.
// A manual item not scored yet counts 0 meanwhile (the formula never waits) and
// is passed on as `pending`, so the screens mark the Category Score not final.
// The section has the Graded Quiz section's shape, so both share one table and
// one export sheet. Pure.
import type { CategorySettings } from "@/lib/graded-quizzes/category"
import { buildGradedQuizSection, type GradedQuizSection } from "@/lib/graded-quizzes/scores"
import { canScore, manualItems, manualTotal, type ManualScores } from "./manual"
import type { LabPack } from "./pack"
import { afterPenalties } from "./penalty"
import { afterDeduction, Deductions } from "./deduction"
import type { LabSubmissionStatus } from "./submissions"

/** What a Counted Lab Submission's points are read from. */
export interface ScoredLabSubmission {
  status: LabSubmissionStatus
  autoTotal: number | null
  /** The Pack Penalties that apply to it (#214). */
  penalties: readonly string[]
  /** The pack of the Version it was checked against. */
  pack: LabPack
  scores: ManualScores
}

/** How the activity log names the Lab Category Score setting. */
export const LAB_CATEGORY_NAME = "คะแนนหมวด Lab"
/** How the activity log names the Project Category Score setting (#213). */
export const PROJECT_CATEGORY_NAME = "คะแนนหมวด Project"

/** A column per released Lab (`quizzes` holds the Labs), each Student's points and the Category Score. */
export type LabSection = GradedQuizSection

export interface LabScoreInput {
  id: number
  title: string
  weekNo: number | null
  releasedAt: string | null
  /** The current Version's pack: its `maxPoints` is the column's full marks. */
  pack: LabPack
  /** userId → their Counted Lab Submission, checked against the pack of its Version. */
  counted: Map<number, ScoredLabSubmission>
  /** Each Student's Milestone Deduction (#220); none for a Lab that isn't a Project Milestone. */
  deductions?: Deductions
}

/**
 * A Counted Lab Submission's points: automatic + manual once checked, less its
 * Pack Penalties (#214) (null before,
 * or when the check failed — 0% in the Category Score), and its manual items not
 * scored yet (none for a check that failed — nothing can be scored on it).
 */
export function labSubmissionScore(sub: ScoredLabSubmission): {
  earned: number | null
  pending: number
} {
  const items = manualItems(sub.pack)
  const pending = sub.status === "error" ? 0 : items.filter((i) => !(i.id in sub.scores)).length
  if (!canScore(sub)) return { earned: null, pending }
  const manual = manualTotal(sub.pack, sub.scores) ?? 0
  return { earned: afterPenalties((sub.autoTotal ?? 0) + manual, sub.pack, sub.penalties), pending }
}

export function buildLabSection(input: {
  settings: CategorySettings
  labs: LabScoreInput[]
  students: { userId: number; idCode: string | null; title: string | null; name: string }[]
}): LabSection {
  return buildGradedQuizSection({
    settings: input.settings,
    quizzes: input.labs.map((lab) => {
      const earned = new Map<number, number | null>()
      const pending = new Map<number, number>()
      const deductions = lab.deductions ?? new Deductions()
      for (const [userId, sub] of lab.counted) {
        const score = labSubmissionScore(sub)
        const deduction = deductions.of(userId)
        // Taken off after the Pack Penalties (#220); waiting for the Check marks the score not final.
        earned.set(userId, score.earned === null ? null : afterDeduction(score.earned, deduction))
        pending.set(userId, score.pending + (deduction.status === "waiting" ? 1 : 0))
      }
      return { id: lab.id, title: lab.title, weekNo: lab.weekNo, max: lab.pack.maxPoints, releasedAt: lab.releasedAt, earned, pending }
    }),
    students: input.students,
  })
}
