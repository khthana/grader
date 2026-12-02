// Reads the re-verify banner (#180) from the DB only: the quizzes, their
// Sitting Windows and Make-ups, and the Last Seen Runner Identity. Never the Verifier.
import type { Queryable } from "@/lib/db"
import type { CourseKey } from "@/lib/courses/types"
import { getSeenIdentity } from "@/lib/runner-identity/seen"
import { listGradedQuizzes } from "./repository"
import { reverifyBanner, scheduleOf, type ReverifyBanner, type SittingOpening } from "./reverify"

interface OpeningRow {
  graded_quiz_id: number
  opens_at: Date | string | null
  closes_at: Date | string | null
}

const iso = (d: Date | string | null) => (d === null ? null : new Date(d).toISOString())

export async function loadReverifyBanner(db: Queryable, course: CourseKey, now: Date): Promise<ReverifyBanner> {
  const quizzes = await listGradedQuizzes(db, course)
  if (quizzes.length === 0) return { changed: [], failed: [], pending: [] }
  // graded_quiz_id is no primary key, so ANY works under pg-mem too.
  const ids = [quizzes.map((q) => q.id)]
  const [windows, makeups] = await Promise.all([
    db.query<OpeningRow>(
      `SELECT graded_quiz_id, opens_at, closes_at FROM graded_quiz_windows WHERE graded_quiz_id = ANY($1::int[])`,
      ids
    ),
    db.query<OpeningRow>(
      `SELECT graded_quiz_id, opens_at, closes_at FROM graded_quiz_makeups WHERE graded_quiz_id = ANY($1::int[])`,
      ids
    ),
  ])
  const openings = new Map<number, SittingOpening[]>()
  for (const r of [...windows.rows, ...makeups.rows]) {
    const list = openings.get(r.graded_quiz_id) ?? []
    list.push({ opensAt: iso(r.opens_at), closesAt: iso(r.closes_at) })
    openings.set(r.graded_quiz_id, list)
  }
  return reverifyBanner(
    quizzes.map((q) => ({
      id: q.id,
      title: q.title,
      verifyStatus: q.verifyStatus,
      toolchain: q.toolchain,
      ...scheduleOf(openings.get(q.id) ?? [], now),
    })),
    (await getSeenIdentity(db))?.identity ?? null
  )
}
