// Pure gate for Admin impersonation. Decides whether an actor may impersonate a
// target, independent of the database/HTTP. The "target exists" check requires
// the DB and stays in the route handler.

/**
 * Impersonation is on in development; in production only when the deployment
 * opts in with `ALLOW_IMPERSONATION=true` (so instructors can see what a
 * Student sees). Every entry is still Admin-only and logged `user.impersonate`.
 */
export function isImpersonationEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.NODE_ENV !== "production" || env.ALLOW_IMPERSONATION === "true"
}

export interface ImpersonateInput {
  actorRoles: string[]
  actorId: number
  targetId: number
  /** `isImpersonationEnabled()` — off = the feature doesn't exist here. */
  enabled: boolean
}

export type ImpersonateCheck =
  | { ok: true }
  | { ok: false; reason: "disabled" | "not-admin" | "self" }

export function canImpersonate(input: ImpersonateInput): ImpersonateCheck {
  if (!input.enabled) return { ok: false, reason: "disabled" }
  if (!input.actorRoles.includes("Admin")) return { ok: false, reason: "not-admin" }
  if (input.actorId === input.targetId) return { ok: false, reason: "self" }
  return { ok: true }
}
