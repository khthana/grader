// Graded Attempts (ADR 0014, #136): a Student's sitting of a Graded Quiz.
// At most one counted attempt (voided_at IS NULL) per (quiz, user) — checked
// here inside the caller's transaction, and held by the partial unique index
// `graded_attempts_one_counted` when two starts race (#143). Timing out is derived on read (`sitting.ts`); `sealIfTimedOut` writes
// it down once the grace has passed.
import type { AttemptSource } from "./exceptions"
import { withTransaction, type Queryable } from "@/lib/db"
import { jsonColumn } from "./repository"
import type { CourseKey } from "@/lib/courses/types"
import { groupKeyOf } from "@/lib/quizzes/windows"
import type { GradedAnswers } from "./answers"
import { deadlineFor, isTimedOutForGood, type AttemptTimes, type SubmitReason } from "./sitting"
import type { AttemptDraw, VariantMap } from "./randomize"

/** A Student's sitting — `AttemptDraw` is what it was given at its start (#138). */
export interface GradedAttempt extends AttemptTimes, AttemptDraw {
  id: number
  gradedQuizId: number
  userId: number
  versionId: number
  startedAt: Date
  answers: GradedAnswers
  source: AttemptSource
  /** When its automatic scores were written (#140); null = not yet. */
  gradedAt: Date | null
  /** Staff moved its deadline (#143). */
  extendedAt: Date | null
  /** Voided by staff (#143) — kept for the record, never counted. */
  voidedAt: Date | null
  voidReason: string | null
}

interface AttemptRow {
  id: number
  graded_quiz_id: number
  user_id: number
  version_id: number
  started_at: Date | string
  deadline_at: Date | string
  submitted_at: Date | string | null
  submit_reason: SubmitReason | null
  variant_map: VariantMap | string
  choice_order: AttemptDraw["choiceOrder"] | string
  question_order: AttemptDraw["questionOrder"] | string
  answers: GradedAnswers | string
  source: AttemptSource
  graded_at: Date | string | null
  extended_at: Date | string | null
  voided_at: Date | string | null
  void_reason: string | null
}

const date = (v: Date | string | null) => (v === null ? null : new Date(v))

const toAttempt = (r: AttemptRow): GradedAttempt => ({
  id: r.id,
  gradedQuizId: r.graded_quiz_id,
  userId: r.user_id,
  versionId: r.version_id,
  startedAt: new Date(r.started_at),
  deadlineAt: new Date(r.deadline_at),
  submittedAt: r.submitted_at === null ? null : new Date(r.submitted_at),
  submitReason: r.submit_reason,
  variantMap: jsonColumn(r.variant_map),
  choiceOrder: jsonColumn(r.choice_order),
  questionOrder: jsonColumn(r.question_order),
  answers: jsonColumn(r.answers),
  source: r.source,
  gradedAt: date(r.graded_at),
  extendedAt: date(r.extended_at),
  voidedAt: date(r.voided_at),
  voidReason: r.void_reason,
})

const COLS = `id, graded_quiz_id, user_id, version_id, started_at, deadline_at, submitted_at, submit_reason,
  variant_map, choice_order, question_order, answers, source, graded_at, extended_at, voided_at, void_reason`

/**
 * A Graded Quiz is **locked** once any attempt exists — voided ones too
 * (ADR 0014): a re-import may then change grading only (`shape.ts`, #144).
 */
export async function isGradedQuizLocked(db: Queryable, gradedQuizId: number): Promise<boolean> {
  const { rows } = await db.query(`SELECT 1 FROM graded_attempts WHERE graded_quiz_id = $1::int LIMIT 1`, [gradedQuizId])
  return rows.length > 0
}

/** The Student's counted (not voided) attempt, or null. */
export async function getCountedAttempt(db: Queryable, gradedQuizId: number, userId: number) {
  const { rows } = await db.query<AttemptRow>(
    `SELECT ${COLS} FROM graded_attempts
     WHERE graded_quiz_id = $1::int AND user_id = $2::int AND voided_at IS NULL`,
    [gradedQuizId, userId]
  )
  return rows.length === 0 ? null : toAttempt(rows[0])
}

/** A counted attempt of this Graded Quiz by its id (staff routes) — null for another quiz's or a voided one. */
export async function getQuizAttempt(db: Queryable, gradedQuizId: number, attemptId: number) {
  const { rows } = await db.query<AttemptRow>(
    `SELECT ${COLS} FROM graded_attempts
     WHERE id = $1::int AND graded_quiz_id = $2::int AND voided_at IS NULL`,
    [attemptId, gradedQuizId]
  )
  return rows.length === 0 ? null : toAttempt(rows[0])
}

/** The Student's counted attempt of each quiz among `quizIds`, by quiz id. */
export async function listCountedAttempts(db: Queryable, quizIds: number[], userId: number) {
  const byQuiz = new Map<number, GradedAttempt>()
  if (quizIds.length === 0) return byQuiz
  const { rows } = await db.query<AttemptRow>(
    `SELECT ${COLS} FROM graded_attempts
     WHERE graded_quiz_id = ANY($1::int[]) AND user_id = $2::int AND voided_at IS NULL`,
    [quizIds, userId]
  )
  for (const r of rows) byQuiz.set(r.graded_quiz_id, toAttempt(r))
  return byQuiz
}

/** Every attempt — voided ones too — of one Student, oldest first (the staff page of one Student, #143). */
export async function listStudentAttempts(db: Queryable, gradedQuizId: number, userId: number): Promise<GradedAttempt[]> {
  const { rows } = await db.query<AttemptRow>(
    `SELECT ${COLS} FROM graded_attempts WHERE graded_quiz_id = $1::int AND user_id = $2::int ORDER BY id`,
    [gradedQuizId, userId]
  )
  return rows.map(toAttempt)
}

/** Every counted attempt of one Graded Quiz (staff views). */
export async function listQuizCountedAttempts(db: Queryable, gradedQuizId: number): Promise<GradedAttempt[]> {
  const { rows } = await db.query<AttemptRow>(
    `SELECT ${COLS} FROM graded_attempts WHERE graded_quiz_id = $1::int AND voided_at IS NULL`,
    [gradedQuizId]
  )
  return rows.map(toAttempt)
}

export interface AttemptStart {
  gradedQuizId: number
  userId: number
  versionId: number
  startedAt: Date
  deadlineAt: Date
  /** Drawn once here and never again — a Student starting twice keeps the first draw. */
  draw: AttemptDraw
  /** Started in their Group's window or their Make-up Sitting (#143). */
  source: AttemptSource
}

/**
 * Start the Student's attempt — or return the one they already have, so
 * starting again never draws a new one. Run inside a transaction.
 */
export async function startAttempt(db: Queryable, data: AttemptStart): Promise<{ attempt: GradedAttempt; started: boolean }> {
  const existing = await getCountedAttempt(db, data.gradedQuizId, data.userId)
  if (existing) return { attempt: existing, started: false }
  const { rows } = await db.query<AttemptRow>(
    `INSERT INTO graded_attempts
       (graded_quiz_id, user_id, version_id, started_at, deadline_at, variant_map, choice_order, question_order, source)
     VALUES ($1::int, $2::int, $3::int, $4, $5, $6::jsonb, $7::jsonb, $8::jsonb, $9)
     RETURNING ${COLS}`,
    [
      data.gradedQuizId,
      data.userId,
      data.versionId,
      data.startedAt,
      data.deadlineAt,
      JSON.stringify(data.draw.variantMap),
      JSON.stringify(data.draw.choiceOrder),
      JSON.stringify(data.draw.questionOrder),
      data.source,
    ]
  )
  return { attempt: toAttempt(rows[0]), started: true }
}

/**
 * `startAttempt` in its own transaction. Two starts racing both find no
 * attempt; the unique index lets one insert — the other gets the winner's.
 */
export async function startAttemptOnce(db: Queryable, data: AttemptStart): Promise<{ attempt: GradedAttempt; started: boolean }> {
  try {
    return await withTransaction((tx) => startAttempt(tx, data))
  } catch (e) {
    const winner = await getCountedAttempt(db, data.gradedQuizId, data.userId)
    if (winner) return { attempt: winner, started: false }
    throw e
  }
}

/**
 * Extend (#143): move a counted attempt's deadline. A timed-out attempt is
 * reopened — not submitted, not graded (it is graded again when it ends; its
 * score rows stay, unread meanwhile, so staff's work on an answer the Student
 * doesn't change survives — #149) — with every answer kept. false when it is voided, another
 * quiz's or was submitted by the Student or staff (`extendRefusal`).
 */
export async function extendAttempt(
  db: Queryable,
  attemptId: number,
  change: { deadlineAt: Date; by: number; at: Date }
): Promise<boolean> {
  const { rows } = await db.query(
    `UPDATE graded_attempts
     SET deadline_at = $2, extended_at = $3, extended_by = $4, submitted_at = NULL, submit_reason = NULL,
         graded_at = NULL, updated_at = $3
     WHERE id = $1::int AND voided_at IS NULL AND (submitted_at IS NULL OR submit_reason = 'timeout')
     RETURNING id`,
    [attemptId, change.deadlineAt, change.at, change.by]
  )
  return rows.length > 0
}

/** Void (#143): the attempt is kept but no longer counted. false when already voided. */
export async function voidAttempt(
  db: Queryable,
  attemptId: number,
  change: { reason: string; by: number; at: Date }
): Promise<boolean> {
  const { rows } = await db.query(
    `UPDATE graded_attempts SET voided_at = $2, voided_by = $3, void_reason = $4, updated_at = $2
     WHERE id = $1::int AND voided_at IS NULL RETURNING id`,
    [attemptId, change.at, change.by, change.reason]
  )
  return rows.length > 0
}

/** Write the attempt's answers — only while it has not been submitted. */
export async function saveAttemptAnswers(db: Queryable, attemptId: number, answers: GradedAnswers): Promise<boolean> {
  const { rows } = await db.query(
    `UPDATE graded_attempts SET answers = $2::jsonb, updated_at = now()
     WHERE id = $1::int AND submitted_at IS NULL RETURNING id`,
    [attemptId, JSON.stringify(answers)]
  )
  return rows.length > 0
}

/** Record the submit — a no-op on an attempt already submitted. */
export async function submitAttempt(db: Queryable, attemptId: number, submittedAt: Date, reason: SubmitReason) {
  await db.query(
    `UPDATE graded_attempts SET submitted_at = $2, submit_reason = $3, updated_at = now()
     WHERE id = $1::int AND submitted_at IS NULL`,
    [attemptId, submittedAt, reason]
  )
}

/** Once past the deadline + grace with nothing stored, write the timeout down (at the deadline). */
export async function sealIfTimedOut(db: Queryable, attempt: GradedAttempt, now: Date): Promise<GradedAttempt> {
  if (!isTimedOutForGood(attempt, now)) return attempt
  await submitAttempt(db, attempt.id, attempt.deadlineAt, "timeout")
  return { ...attempt, submittedAt: attempt.deadlineAt, submitReason: "timeout" }
}

/** A Group's running attempts started from its window — not a Make-up's, not voided, not staff-extended (#143). */
async function runningWindowAttempts(db: Queryable, course: CourseKey, gradedQuizId: number, groupKey: string) {
  const { rows } = await db.query<{ id: number; started_at: Date | string; deadline_at: Date | string; study_group: string | null }>(
    `SELECT a.id, a.started_at, a.deadline_at, e.study_group
     FROM graded_attempts a
     JOIN enrollments e ON e.user_id = a.user_id
       AND e.course_code = $2 AND e.course_year = $3::int AND e.course_semester = $4::int
     WHERE a.graded_quiz_id = $1::int AND a.source = 'window' AND a.submitted_at IS NULL AND a.voided_at IS NULL
       AND a.extended_at IS NULL`,
    [gradedQuizId, course.code, course.year, course.semester]
  )
  return rows
    .filter((r) => groupKeyOf(r.study_group) === groupKey)
    .map((r) => ({ id: r.id, startedAt: new Date(r.started_at), deadlineAt: new Date(r.deadline_at) }))
}

/**
 * A Group's open window was extended from `wasClosesAt` to `closesAt` (#204):
 * the running attempts the old close was ending get the time too, up to their
 * time per person — min(start + time per person, the new close), never earlier
 * than they had. An attempt ending by its own time (or already over) is left.
 */
export async function extendWindowDeadlines(
  db: Queryable,
  course: CourseKey,
  gradedQuizId: number,
  groupKey: string,
  window: { wasClosesAt: Date; closesAt: Date },
  limitMin: number
): Promise<void> {
  for (const a of await runningWindowAttempts(db, course, gradedQuizId, groupKey)) {
    if (a.deadlineAt.getTime() !== window.wasClosesAt.getTime()) continue
    const next = deadlineFor(a.startedAt, limitMin, window.closesAt)
    if (next > a.deadlineAt) await db.query(`UPDATE graded_attempts SET deadline_at = $2 WHERE id = $1::int`, [a.id, next])
  }
}

/**
 * A Group's window now closes at `closesAt`: the running attempts its
 * Students started from it end there too (an attempt's deadline never
 * outlasts the window it was started in) — unless staff extended it (#143).
 */
export async function clampWindowDeadlines(
  db: Queryable,
  course: CourseKey,
  gradedQuizId: number,
  groupKey: string,
  closesAt: Date
): Promise<void> {
  for (const a of await runningWindowAttempts(db, course, gradedQuizId, groupKey)) {
    if (a.deadlineAt <= closesAt) continue
    await db.query(`UPDATE graded_attempts SET deadline_at = $2 WHERE id = $1::int`, [a.id, closesAt])
  }
}
