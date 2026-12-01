// The live view of a Graded Quiz's sittings for staff (#137): per Group its
// window, its Access Code while it can still be used, and how many of its
// Students have started / are working / have submitted — plus who is locked
// out by wrong codes, and each Student's Attempt Events counted by kind.
// `sittingLive` is the pure tally; `loadSittingLive` reads what it needs.
// Polled by the staff page and the projector page.
import type { Queryable } from "@/lib/db"
import type { CourseKey } from "@/lib/courses/types"
import { groupKeyOf, groupLabel, quizGroups } from "@/lib/quizzes/windows"
import { listQuizCountedAttempts } from "./attempt-repository"
import { listEventKinds } from "./event-repository"
import { tallyEvents, type AttemptEventKind, type EventCounts } from "./events"
import { codeTries } from "./lockout"
import { listCodeLockouts, type StoredCodeLockout } from "./lockout-repository"
import { attemptStatus, sittingState, type AttemptTimes, type SittingState } from "./sitting"
import { sittingWindowFor } from "./exceptions"
import { listSittingWindows, type SittingWindow } from "./windows"
import { listMakeups, type StoredMakeup } from "./makeup-repository"

export interface LiveRosterEntry {
  userId: number
  idCode: string | null
  title: string | null
  name: string
  groupKey: string
}

export interface LiveGroup {
  groupKey: string
  label: string
  state: SittingState
  opensAt: string | null
  closesAt: string | null
  /** The code to show the room — only while the window is open. */
  accessCode: string | null
  enrolled: number
  started: number
  inProgress: number
  submitted: number
}

/** A Student as staff see them listed: who, and their Group's label. */
export interface LiveStudent extends LiveRosterEntry {
  groupLabel: string
}

export interface LiveLockout extends LiveStudent {
  wrongCount: number
}

export interface LiveEvents extends LiveStudent {
  counts: EventCounts
}

export interface SittingLive {
  groups: LiveGroup[]
  /** Students locked out of their window (their Make-up's or their Group's) while it is open. */
  lockouts: LiveLockout[]
  /** Students with any Attempt Event, each with a count per kind (#139). */
  events: LiveEvents[]
  serverNow: string
}

const NO_WINDOW = { opensAt: null, closesAt: null }
export const liveStudent = (r: LiveRosterEntry): LiveStudent => ({ ...r, groupLabel: groupLabel(r.groupKey) })

export function sittingLive(
  input: {
    groups: string[]
    windows: SittingWindow[]
    roster: LiveRosterEntry[]
    attempts: (AttemptTimes & { userId: number })[]
    lockouts: StoredCodeLockout[]
    events: { userId: number; kind: AttemptEventKind }[]
    /** Make-up Sittings — a Student's replaces their Group's window (#143). */
    makeups?: StoredMakeup[]
  },
  now: Date
): SittingLive {
  const windowOf = new Map(input.windows.map((w) => [w.groupKey, w]))
  const groupOf = new Map(input.roster.map((r) => [r.userId, r.groupKey]))
  const groups = input.groups.map((groupKey): LiveGroup => {
    const w = windowOf.get(groupKey)
    const state = sittingState(w ?? NO_WINDOW, now)
    const attempts = input.attempts.filter((a) => groupOf.get(a.userId) === groupKey)
    const submitted = attempts.filter((a) => attemptStatus(a, now).submitted).length
    return {
      groupKey,
      label: groupLabel(groupKey),
      state,
      opensAt: w?.opensAt?.toISOString() ?? null,
      closesAt: w?.closesAt?.toISOString() ?? null,
      accessCode: state === "open" ? (w?.accessCode ?? null) : null,
      enrolled: input.roster.filter((r) => r.groupKey === groupKey).length,
      started: attempts.length,
      inProgress: attempts.length - submitted,
      submitted,
    }
  })
  const makeupOf = new Map((input.makeups ?? []).map((m) => [m.userId, m]))
  /** The code a Student types now — of the window they sit in (`sittingWindowFor`), while open. */
  const codeFor = (r: LiveRosterEntry) => {
    const { window } = sittingWindowFor(r.groupKey, windowOf.get(r.groupKey) ?? null, makeupOf.get(r.userId) ?? null)
    return window && sittingState(window, now) === "open" ? window.accessCode : null
  }
  const lockouts = input.roster.flatMap((r): LiveLockout[] => {
    const stored = input.lockouts.find((l) => l.userId === r.userId) ?? null
    const tries = codeTries(stored, codeFor(r))
    return tries.locked ? [{ ...liveStudent(r), wrongCount: tries.wrongCount }] : []
  })
  const tally = tallyEvents(input.events)
  const events = input.roster.flatMap((r): LiveEvents[] => {
    const counts = tally.get(r.userId)
    return counts ? [{ ...liveStudent(r), counts }] : []
  })
  return { groups, lockouts, events, serverNow: now.toISOString() }
}

/** The course's enrolled Students with their current Group, by id code. */
export async function listLiveRoster(db: Queryable, course: CourseKey): Promise<LiveRosterEntry[]> {
  const { rows } = await db.query<{
    user_id: number
    id_code: string | null
    title_th: string | null
    name: string
    study_group: string | null
  }>(
    `SELECT e.user_id, u.id_code, u.title_th, u.name, e.study_group
     FROM enrollments e JOIN users u ON u.id = e.user_id
     WHERE e.course_code = $1 AND e.course_year = $2::int AND e.course_semester = $3::int
     ORDER BY u.id_code, u.name`,
    [course.code, course.year, course.semester]
  )
  return rows.map((r) => ({
    userId: r.user_id,
    idCode: r.id_code,
    title: r.title_th,
    name: r.name,
    groupKey: groupKeyOf(r.study_group),
  }))
}

export async function loadSittingLive(
  db: Queryable,
  course: CourseKey,
  gradedQuizId: number,
  now: Date
): Promise<SittingLive> {
  const windows = await listSittingWindows(db, gradedQuizId)
  return sittingLive(
    {
      groups: await quizGroups(db, course, windows),
      windows,
      roster: await listLiveRoster(db, course),
      attempts: await listQuizCountedAttempts(db, gradedQuizId),
      lockouts: await listCodeLockouts(db, gradedQuizId),
      events: await listEventKinds(db, gradedQuizId),
      makeups: await listMakeups(db, gradedQuizId),
    },
    now
  )
}
