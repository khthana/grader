// A changed toolchain (#179, change doc §2.2, ADR 0015 note 2026-12-02): the one
// rule for a Graded Quiz Version verified on another compiler or Valgrind than the
// Verifier runs now. Opening a Sitting on it is refused until a manager verifies it
// again; another image alone only warns; the Verifier down falls back on the Last
// Seen Runner Identity. Only a `passed` Version is compared — `not-needed` has
// nothing to verify, and `failed` / `pending` are refused by `canOpenSitting`.
// Pure, client-safe.
import type { VerifyStatus } from "./repository"
import type { VerifierToolchain } from "./verifier"

/** A Version's toolchain against an identity: unknown when either is missing. */
export type ToolchainMatch = "same" | "digest-only" | "changed" | "unknown"

export function compareToolchain(version: VerifierToolchain | null, identity: VerifierToolchain | null): ToolchainMatch {
  if (!version || !identity) return "unknown"
  if (version.compiler !== identity.compiler || version.valgrind !== identity.valgrind) return "changed"
  return version.imageDigest === identity.imageDigest ? "same" : "digest-only"
}

/** The Last Seen Runner Identity: what the system last read from the Verifier, and when (ISO). */
export interface SeenIdentity {
  identity: VerifierToolchain
  at: string
}

/** What opening a Sitting knows: the live identity (null = the Verifier didn't answer) and the last seen one. */
export interface IdentityReading {
  live: VerifierToolchain | null
  seen: SeenIdentity | null
}

export type ToolchainOpenCheck = { refused: true; error: string } | { refused: false; warning: string | null }

/** Nothing to check (nothing opens, or the Version has no program verified on a toolchain). */
export const NO_TOOLCHAIN_CHECK: ToolchainOpenCheck = { refused: false, warning: null }

export const TOOLCHAIN_CHANGED_ERROR = "ต้อง verify ใหม่ — ข้อสอบ Version นี้ verify กับ compiler หรือ Valgrind รุ่นอื่น"
/** Opened anyway on such a Version, for a kind whose change only warns (`kindRules#toolchainChangeRefuses`, #196 — X7). */
export const CHANGED_OPENS_WARNING = "ข้อสอบ Version นี้ verify กับ compiler หรือ Valgrind รุ่นอื่น — เปิดแล้ว ควร verify ใหม่"
export const DIGEST_WARNING = "image ของ Verifier เปลี่ยน (compiler และ Valgrind รุ่นเดิม) — เปิดได้"
const NEVER_SEEN_WARNING = "ตรวจรุ่นเครื่องมือไม่ได้ (ติดต่อ Verifier ไม่ได้)"
const NO_VERSION_TOOLCHAIN_WARNING = "ตรวจรุ่นเครื่องมือไม่ได้ (Version นี้ไม่มีข้อมูลรุ่นที่ใช้ verify)"

const seenTime = (iso: string) =>
  new Date(iso).toLocaleString("th-TH", { timeZone: "Asia/Bangkok", dateStyle: "medium", timeStyle: "short" })

/**
 * Opening a Sitting Window or a Make-up on a Version verified with `version`.
 * `changeRefuses` false (an Exit Ticket, #196) opens a changed toolchain with a warning.
 */
export function toolchainOpenCheck(
  status: VerifyStatus,
  version: VerifierToolchain | null,
  reading: IdentityReading,
  changeRefuses = true
): ToolchainOpenCheck {
  if (status !== "passed") return NO_TOOLCHAIN_CHECK
  const identity = reading.live ?? reading.seen?.identity ?? null
  if (!identity) return { refused: false, warning: NEVER_SEEN_WARNING }
  if (!version) return { refused: false, warning: NO_VERSION_TOOLCHAIN_WARNING }
  const match = compareToolchain(version, identity)
  if (match === "changed") {
    return changeRefuses ? { refused: true, error: TOOLCHAIN_CHANGED_ERROR } : { refused: false, warning: CHANGED_OPENS_WARNING }
  }
  if (!reading.live) {
    return { refused: false, warning: `ตรวจรุ่นเครื่องมือไม่ได้ ใช้ข้อมูลล่าสุดเมื่อ ${seenTime(reading.seen!.at)}` }
  }
  return { refused: false, warning: match === "digest-only" ? DIGEST_WARNING : null }
}

/** The badge a quiz earns: changed = must verify again before opening; digest-only = opens with a warning. */
export type ToolchainState = "changed" | "digest-only" | null

/** The badge a page shows from the last seen identity alone (no Verifier call): null = nothing to show. */
export function toolchainState(
  status: VerifyStatus,
  version: VerifierToolchain | null,
  seen: VerifierToolchain | null
): ToolchainState {
  if (status !== "passed") return null
  const match = compareToolchain(version, seen)
  return match === "changed" || match === "digest-only" ? match : null
}

/** Staff's Sitting page while an open Sitting runs on such a Version (#181) — starting is never blocked. */
export const OPEN_ON_CHANGED_WARNING =
  "รอบสอบที่เปิดอยู่ใช้ข้อสอบที่ verify กับ compiler หรือ Valgrind รุ่นอื่น — นักศึกษายังเริ่มทำได้ ควร verify ใหม่"

const describe = (t: VerifierToolchain) => `${t.compiler ?? "?"} · ${t.valgrind ?? "?"}`

/** The two toolchains, for the log: what the Version was verified on, and what the Verifier runs. */
export const toolchainChangeDetail = (version: VerifierToolchain, seen: VerifierToolchain) =>
  `verify ด้วย ${describe(version)}; Verifier ล่าสุด ${describe(seen)}`
