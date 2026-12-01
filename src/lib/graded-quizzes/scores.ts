// The Graded Quiz section of the Gradebook and Scorebook (#146): one column per
// released Graded Quiz — the Student's effective total (`results.ts`, so a
// review or override counts as everywhere else) — and the Category Score over
// them. Unreleased Quizzes are never part of it. Pure and client-safe.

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
  category: number
}

export interface GradedQuizSection {
  settings: CategorySettings
  quizzes: GradedQuizColumn[]
  students: GradedQuizScoreRow[]
}

type Student = Pick<GradedQuizScoreRow, "userId" | "idCode" | "title" | "name">

/** `earned` per quiz: userId → effective total (absent / null = no counted, graded attempt). */
export function buildGradedQuizSection(input: {
  settings: CategorySettings
  quizzes: (GradedQuizColumn & { releasedAt: string | null; earned: Map<number, number | null> })[]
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
        category: categoryScore(
          released.map((q) => ({ earned: scores[q.id], max: q.max })),
          input.settings
        ),
      }
    }),
  }
}
