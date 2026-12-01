// The Graded Quiz section of the Gradebook and Scorebook (#146): one column per
// released Graded Quiz — the Student's effective total (`results.ts`, so a
// review or override counts as everywhere else) — and the Category Score over
// them. Unreleased Quizzes are never part of it. A short answer not yet
// reviewed counts 0 meanwhile (the formula never waits — #148), so each row
// also says how many are still waiting per Quiz and the screens mark the
// Category Score as not final (`isCategoryFinal`). Pure and client-safe.

import { categoryScore, type CategorySettings } from "./category"

export interface GradedQuizColumn {
  id: number
  title: string
  weekNo: number | null
  /** The full marks of the current Version (a regrade moves every attempt onto it). */
  max: number
}

export interface GradedQuizScoreRow {
  userId: number
  idCode: string | null
  /** The Title (คำนำหน้า), kept apart from `name` — see users/name.ts#fullName. */
  title: string | null
  name: string
  /** quizId → the effective total; null = no counted, graded attempt (0% in the Category Score). */
  scores: Record<number, number | null>
  /** quizId → short answers in the counted attempt still waiting for review (counted 0 in `scores` meanwhile). */
  pending: Record<number, number>
  category: number
}

export interface GradedQuizSection {
  settings: CategorySettings
  quizzes: GradedQuizColumn[]
  students: GradedQuizScoreRow[]
}

type Student = Pick<GradedQuizScoreRow, "userId" | "idCode" | "title" | "name">

/** The Category Score is final once no short answer of a released Quiz is waiting for review. */
export function isCategoryFinal(row: Pick<GradedQuizScoreRow, "pending">): boolean {
  return Object.values(row.pending).every((n) => n === 0)
}

/**
 * `earned` per quiz: userId → effective total (absent / null = no counted, graded attempt);
 * `pending`: userId → short answers waiting for review (absent = none).
 */
export function buildGradedQuizSection(input: {
  settings: CategorySettings
  quizzes: (GradedQuizColumn & {
    releasedAt: string | null
    earned: Map<number, number | null>
    pending: Map<number, number>
  })[]
  students: Student[]
}): GradedQuizSection {
  const released = input.quizzes.filter((q) => q.releasedAt !== null)
  return {
    settings: input.settings,
    quizzes: released.map(({ id, title, weekNo, max }) => ({ id, title, weekNo, max })),
    students: input.students.map((s) => {
      const scores = Object.fromEntries(released.map((q) => [q.id, q.earned.get(s.userId) ?? null]))
      return {
        ...s,
        scores,
        pending: Object.fromEntries(released.map((q) => [q.id, q.pending.get(s.userId) ?? 0])),
        category: categoryScore(
          released.map((q) => ({ earned: scores[q.id], max: q.max })),
          input.settings
        ),
      }
    }),
  }
}
