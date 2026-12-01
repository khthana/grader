import { describe, it, expect } from "vitest"
import { canImpersonate, isImpersonationEnabled } from "./impersonation"

const base = {
  actorRoles: ["Admin"],
  actorId: 1,
  targetId: 2,
  enabled: true,
}

describe("canImpersonate", () => {
  it("allows an Admin to impersonate another user when enabled", () => {
    expect(canImpersonate(base)).toEqual({ ok: true })
  })

  it("refuses when impersonation is switched off", () => {
    expect(canImpersonate({ ...base, enabled: false })).toEqual({
      ok: false,
      reason: "disabled",
    })
  })

  it("refuses a non-Admin actor", () => {
    expect(canImpersonate({ ...base, actorRoles: ["Instructor", "TA"] })).toEqual({
      ok: false,
      reason: "not-admin",
    })
  })

  it("refuses impersonating yourself", () => {
    expect(canImpersonate({ ...base, targetId: base.actorId })).toEqual({
      ok: false,
      reason: "self",
    })
  })
})

describe("isImpersonationEnabled", () => {
  it("is on outside production", () => {
    expect(isImpersonationEnabled({ NODE_ENV: "development" })).toBe(true)
    expect(isImpersonationEnabled({ NODE_ENV: "test" })).toBe(true)
  })

  it("is off in production unless ALLOW_IMPERSONATION=true", () => {
    expect(isImpersonationEnabled({ NODE_ENV: "production" })).toBe(false)
    expect(isImpersonationEnabled({ NODE_ENV: "production", ALLOW_IMPERSONATION: "false" })).toBe(false)
    expect(isImpersonationEnabled({ NODE_ENV: "production", ALLOW_IMPERSONATION: "1" })).toBe(false)
    expect(isImpersonationEnabled({ NODE_ENV: "production", ALLOW_IMPERSONATION: "true" })).toBe(true)
  })
})
