// Runner Identity changes (#166, CONTEXT "Runner Identity"): the one rule for
// when a Lab's current Version has its Fixtures checked again. What a failed
// re-check means for opening Lab Windows is `windows.ts#labOpenRefused`. Pure.
import type { FixturesStatus } from "./repository"
import type { RunnerIdentity } from "./runner"

/** A re-check after the identity changed: queued, or its Fixtures no longer pass. Null = none (or it passed). */
export type RecheckStatus = "pending" | "failed"

/** One string per identity — every part counts (compiler, Valgrind, image). */
export const identityKey = (identity: RunnerIdentity | null): string =>
  JSON.stringify(identity ? [identity.compiler, identity.valgrind, identity.imageDigest] : null)

/**
 * A Version whose Fixtures passed is checked again when the identity it was last
 * checked on — or last queued a re-check for — isn't the Runner's now. So one
 * change queues one re-check, and going back to the old identity checks again.
 * A pending / failed Version's own Fixtures check decides it instead.
 */
export function needsRecheck(
  version: { fixturesStatus: FixturesStatus; identity: RunnerIdentity | null; recheckIdentity: string | null },
  live: RunnerIdentity
): boolean {
  if (version.fixturesStatus !== "passed") return false
  return (version.recheckIdentity ?? identityKey(version.identity)) !== identityKey(live)
}

/** Why a Lab Window / Extension can't open — the first half of the 409's message. */
export const openRefusedReason = (recheck: RecheckStatus | null): string =>
  recheck === "failed"
    ? "รุ่นเครื่องตรวจเปลี่ยน และ fixtures ของ Lab Version ปัจจุบันไม่ผ่านแล้ว"
    : "Lab Version ปัจจุบันยังตรวจ fixtures ไม่ผ่าน"

/**
 * Course Duplication (#167): a copied Lab Version is `passed` at once only when
 * its source passed — with no re-check waiting or failed — on the very identity
 * the Runner reports now (`live`; null = unreachable). Otherwise its Fixtures
 * are queued, like any new Version.
 */
export function copyKeepsFixtures(
  source: { fixturesStatus: FixturesStatus; recheckStatus: RecheckStatus | null; identity: RunnerIdentity | null },
  live: RunnerIdentity | null
): boolean {
  return (
    live !== null &&
    source.fixturesStatus === "passed" &&
    source.recheckStatus === null &&
    identityKey(source.identity) === identityKey(live)
  )
}
