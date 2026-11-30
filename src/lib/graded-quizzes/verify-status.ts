// Whether a Version's verify status lets a Sitting open (#141, ADR 0015) — the
// one rule, client-safe (the windows route, starting an attempt, the report UI).
import type { VerifyStatus } from "./repository"

/** A Sitting Window opens only on a Version verified — or with nothing to verify. */
export const canOpenSitting = (status: VerifyStatus) => status === "passed" || status === "not-needed"
