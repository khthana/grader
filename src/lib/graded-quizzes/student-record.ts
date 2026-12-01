// The staff page of one Student on a Graded Quiz (#143): every attempt —
// voided ones too — with its Variants, answers, scores and state, their
// Attempt Events and their Make-up Sitting. Where staff Extend, Void and give
// a Make-up. Staff only; built on `resultFor({ staff: true })`.
import type { AttemptSource } from "./exceptions"
import type { Queryable } from "@/lib/db"
import type { CourseKey } from "@/lib/courses/types"
import { fullName } from "@/lib/users/name"
import { listStudentAttempts, type GradedAttempt } from "./attempt-repository"
import { listStudentEvents, type StoredAttemptEvent } from "./event-repository"
import { listAttemptScores, listScoreHistory, settleAttempt, type ScoreHistoryEntry } from "./grading-repository"
import { listLiveRoster, liveStudent, type LiveStudent } from "./live"
import { getMakeup } from "./makeup-repository"
import { getVersionContent, type GradedQuizDetail } from "./repository"
import { attemptStatus, sittingState, type SittingState, type SubmitReason } from "./sitting"
import { resultFor, type StudentResult } from "./student-view"

export interface RecordAttempt {
  id: number
  counted: boolean
  source: AttemptSource
  status: "in-progress" | "submitted"
  submitReason: SubmitReason | null
  startedAt: string
  deadlineAt: string
  submittedAt: string | null
  extendedAt: string | null
  voided: { at: string; reason: string } | null
  /** Trace questionId → the Variant it was given. */
  variants: Record<string, string>
  /** Answers, key and scores (null until graded). */
  result: StudentResult | null
  /** What regrades (#144) and Extends (#149) replaced, oldest first. */
  history: ScoreHistoryEntry[]
}

export interface StudentRecord {
  student: LiveStudent
  makeup: { opensAt: string; closesAt: string; accessCode: string; reason: string; state: SittingState } | null
  attempts: RecordAttempt[]
  events: StoredAttemptEvent[]
}

const iso = (d: Date | null) => d?.toISOString() ?? null

async function recordAttempt(db: Queryable, quiz: GradedQuizDetail, stored: GradedAttempt, now: Date): Promise<RecordAttempt> {
  // A counted attempt is brought up to date on this read, like every staff read.
  const a = stored.voidedAt ? stored : await settleAttempt(db, stored, now)
  const content = await getVersionContent(db, a.versionId)
  const scores = a.gradedAt ? await listAttemptScores(db, a.id) : []
  const { submitted, reason } = attemptStatus(a, now)
  return {
    id: a.id,
    counted: a.voidedAt === null,
    source: a.source,
    status: submitted ? "submitted" : "in-progress",
    submitReason: reason,
    startedAt: a.startedAt.toISOString(),
    deadlineAt: a.deadlineAt.toISOString(),
    submittedAt: iso(a.submittedAt),
    extendedAt: iso(a.extendedAt),
    voided: a.voidedAt ? { at: a.voidedAt.toISOString(), reason: a.voidReason ?? "" } : null,
    variants: a.variantMap,
    result: content && resultFor({ staff: true }, quiz, content, a, scores),
    history: await listScoreHistory(db, a.id),
  }
}

/** One enrolled Student's record on `quiz`, or null when they aren't enrolled in the course. */
export async function loadStudentRecord(
  db: Queryable,
  course: CourseKey,
  quiz: GradedQuizDetail,
  userId: number,
  now: Date
): Promise<StudentRecord | null> {
  const entry = (await listLiveRoster(db, course)).find((r) => r.userId === userId)
  if (!entry) return null
  const makeup = await getMakeup(db, quiz.id, userId)
  const attempts: RecordAttempt[] = []
  for (const a of await listStudentAttempts(db, quiz.id, userId)) attempts.push(await recordAttempt(db, quiz, a, now))
  return {
    student: liveStudent(entry),
    makeup: makeup && {
      opensAt: makeup.opensAt.toISOString(),
      closesAt: makeup.closesAt.toISOString(),
      accessCode: makeup.accessCode,
      reason: makeup.reason,
      state: sittingState(makeup, now),
    },
    attempts,
    events: await listStudentEvents(db, quiz.id, userId),
  }
}

/** "6501 นายสมชาย ใจดี" — how the Activity Log names a Student. */
export const studentLabel = (s: { idCode: string | null; title: string | null; name: string }) =>
  [s.idCode, fullName(s)].filter(Boolean).join(" ")

/** An instant as the Activity Log writes it (Bangkok time). */
export const logTime = (d: Date) =>
  d.toLocaleString("th-TH", { timeZone: "Asia/Bangkok", dateStyle: "short", timeStyle: "short" })
