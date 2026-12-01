// Attempt Event storage (#137, #139). What the kinds mean and what a Student
// may report is `events.ts`; this only writes and reads the rows.
import type { Queryable } from "@/lib/db"
import type { AttemptEventKind } from "./events"

export async function recordAttemptEvent(
  db: Queryable,
  input: {
    gradedQuizId: number
    userId: number
    /** null for an event before there is an attempt (a wrong Access Code). */
    attemptId: number | null
    kind: AttemptEventKind
    at: Date
    detail: object
  }
): Promise<void> {
  await db.query(
    `INSERT INTO graded_attempt_events (graded_quiz_id, user_id, attempt_id, kind, at, detail)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [input.gradedQuizId, input.userId, input.attemptId, input.kind, input.at, JSON.stringify(input.detail)]
  )
}

/**
 * Every event of a Graded Quiz as (Student, kind) — enough to count them.
 * `countedOnly` leaves out the events of a voided attempt (the report, #145).
 */
export async function listEventKinds(
  db: Queryable,
  gradedQuizId: number,
  opts: { countedOnly?: boolean } = {}
): Promise<{ userId: number; kind: AttemptEventKind }[]> {
  const { rows } = await db.query<{ user_id: number; kind: AttemptEventKind }>(
    `SELECT e.user_id, e.kind FROM graded_attempt_events e
     LEFT JOIN graded_attempts a ON a.id = e.attempt_id
     WHERE e.graded_quiz_id = $1::int${opts.countedOnly ? " AND a.voided_at IS NULL" : ""}`,
    [gradedQuizId]
  )
  return rows.map((r) => ({ userId: r.user_id, kind: r.kind }))
}

export interface StoredAttemptEvent {
  attemptId: number | null
  kind: AttemptEventKind
  at: string
  detail: Record<string, unknown>
}

/** One Student's events of a Graded Quiz, oldest first (the staff page of one Student, #143). */
export async function listStudentEvents(db: Queryable, gradedQuizId: number, userId: number): Promise<StoredAttemptEvent[]> {
  const { rows } = await db.query<{ attempt_id: number | null; kind: AttemptEventKind; at: Date | string; detail: unknown }>(
    `SELECT attempt_id, kind, at, detail FROM graded_attempt_events
     WHERE graded_quiz_id = $1::int AND user_id = $2::int ORDER BY at, id`,
    [gradedQuizId, userId]
  )
  return rows.map((r) => ({
    attemptId: r.attempt_id,
    kind: r.kind,
    at: new Date(r.at).toISOString(),
    detail: (typeof r.detail === "string" ? JSON.parse(r.detail) : r.detail) as Record<string, unknown>,
  }))
}
