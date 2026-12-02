// The re-verify banner (#180, change doc §2.2): what a course's managers see on
// every page after the Verifier's toolchain changed. Pure, client-safe — the
// loader (`reverify-loader.ts`) reads the DB only, never the Verifier.
import type { VerifyStatus } from "./repository"
import { toolchainState } from "./toolchain"
import type { VerifierToolchain } from "./verifier"

/** One Graded Quiz as the banner needs it. */
export interface ReverifyCandidate {
  id: number
  title: string
  verifyStatus: VerifyStatus
  toolchain: VerifierToolchain | null
  /** Ever had a Sitting scheduled: a window with an opening, or a Make-up. */
  everScheduled: boolean
  /** The earliest opening of a window or Make-up not yet over (ISO), else null. */
  nextOpening: string | null
}

export interface ReverifyQuiz {
  id: number
  title: string
  /** The Sitting it gates (ISO) — scheduled quizzes come first. */
  scheduledAt: string | null
}

export interface ReverifyBanner {
  /** Current `passed` Versions verified on another compiler or Valgrind than the last seen one. */
  changed: ReverifyQuiz[]
  /** Current `failed` Versions of quizzes that ever had a Sitting scheduled (a draft failing at import isn't counted). */
  failed: ReverifyQuiz[]
  /**
   * Current `pending` Versions of quizzes that ever had a Sitting scheduled — a verify
   * that couldn't reach the Verifier (e.g. "verify ทั้งหมด" while it was down): they
   * can't open a Sitting either, so they stay on the banner to verify again.
   */
  pending: ReverifyQuiz[]
}

/** A Sitting Window or Make-up as stored: an opening (null = never set) and a close. */
export interface SittingOpening {
  opensAt: string | null
  closesAt: string | null
}

/** Ever scheduled (any opening set), and the earliest opening of one not yet over at `now` (ISO, else null). */
export function scheduleOf(openings: SittingOpening[], now: Date): { everScheduled: boolean; nextOpening: string | null } {
  const set = openings.filter((o) => o.opensAt !== null)
  const upcoming = set
    .filter((o) => o.closesAt === null || Date.parse(o.closesAt) > now.getTime())
    .map((o) => Date.parse(o.opensAt!))
  return {
    everScheduled: set.length > 0,
    nextOpening: upcoming.length > 0 ? new Date(Math.min(...upcoming)).toISOString() : null,
  }
}

const toQuiz = (c: ReverifyCandidate): ReverifyQuiz => ({ id: c.id, title: c.title, scheduledAt: c.nextOpening })

/** Scheduled first by date, then the rest by title. */
function scheduledFirst(a: ReverifyQuiz, b: ReverifyQuiz): number {
  if (a.scheduledAt && b.scheduledAt) return Date.parse(a.scheduledAt) - Date.parse(b.scheduledAt)
  if (a.scheduledAt || b.scheduledAt) return a.scheduledAt ? -1 : 1
  return a.title.localeCompare(b.title, "th")
}

export function reverifyBanner(candidates: ReverifyCandidate[], seen: VerifierToolchain | null): ReverifyBanner {
  return {
    changed: candidates
      .filter((c) => toolchainState(c.verifyStatus, c.toolchain, seen) === "changed")
      .map(toQuiz)
      .sort(scheduledFirst),
    failed: candidates
      .filter((c) => c.verifyStatus === "failed" && c.everScheduled)
      .map(toQuiz)
      .sort(scheduledFirst),
    pending: candidates
      .filter((c) => c.verifyStatus === "pending" && c.everScheduled)
      .map(toQuiz)
      .sort(scheduledFirst),
  }
}

/** What "verify ทั้งหมด" verifies: the changed ones, then those left pending — scheduled first in each. */
export const toVerify = (b: ReverifyBanner): ReverifyQuiz[] => [...b.changed, ...b.pending]

/** A banner with nothing to say renders nothing. */
export const isBannerEmpty = (b: ReverifyBanner) => b.changed.length === 0 && b.failed.length === 0 && b.pending.length === 0
