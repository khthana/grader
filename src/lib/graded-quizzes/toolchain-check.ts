// Reading the Verifier's toolchain for a Graded Quiz (#179): opening a Sitting asks
// `/health` (2 s) and falls back on the Last Seen Runner Identity; every reading
// and every verify reply is remembered as seen. The rule itself is `toolchain.ts`.
import type { Queryable } from "@/lib/db"
import { getSeenIdentity, getSeenToolchain, recordSeenIdentity } from "@/lib/runner-identity/seen"
import type { GradedQuizRecord } from "./repository"
import {
  NO_TOOLCHAIN_CHECK,
  toolchainOpenCheck,
  toolchainState,
  type IdentityReading,
  type ToolchainOpenCheck,
  type ToolchainState,
} from "./toolchain"
import type { GradedQuizContent } from "./import"
import { kindRules } from "./kind"
import { verifyContent, type VerifyReport } from "./verify"
import { getQuizVerifier, VerifierUnavailableError, type QuizVerifier } from "./verifier"

/** The live identity (remembered as seen), or — the Verifier not answering — the last seen one. */
export async function readIdentity(db: Queryable, now: Date, verifier: QuizVerifier = getQuizVerifier()): Promise<IdentityReading> {
  try {
    const live = await verifier.identity()
    await recordSeenIdentity(db, live, now)
    return { live, seen: null }
  } catch (err) {
    if (!(err instanceof VerifierUnavailableError)) throw err
    return { live: null, seen: await getSeenIdentity(db) }
  }
}

/** Whether a Sitting Window or Make-up may open on `quiz`'s current Version, toolchain-wise (by its kind's rule, #196 — X7). */
export async function checkToolchainForOpening(db: Queryable, quiz: GradedQuizRecord, now: Date): Promise<ToolchainOpenCheck> {
  // `toolchainOpenCheck` says the same — this only spares the Verifier a /health call.
  if (quiz.verifyStatus !== "passed") return NO_TOOLCHAIN_CHECK
  return toolchainOpenCheck(
    quiz.verifyStatus,
    quiz.toolchain,
    await readIdentity(db, now),
    kindRules(quiz.kind).toolchainChangeRefuses
  )
}

/**
 * `verifyContent`, remembering the toolchain a reply carried as seen — every verify
 * route goes through this, the preview too (it saves no Version, but it did see the Verifier).
 */
export async function verifyAndRemember(db: Queryable, content: GradedQuizContent, now = new Date()): Promise<VerifyReport> {
  const report = await verifyContent(content)
  if (report.toolchain) await recordSeenIdentity(db, report.toolchain, now)
  return report
}

/** Each quiz with the badge its toolchain earns against the last seen identity — no Verifier call (the list, the quiz page). */
export async function withToolchainState<Q extends GradedQuizRecord>(
  db: Queryable,
  quizzes: Q[]
): Promise<(Q & { toolchainState: ToolchainState })[]> {
  const seen = await getSeenToolchain(db)
  return quizzes.map((q) => ({ ...q, toolchainState: toolchainState(q.verifyStatus, q.toolchain, seen) }))
}
