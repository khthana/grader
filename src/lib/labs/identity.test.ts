import { describe, it, expect } from "vitest"
import { copyKeepsFixtures, identityKey, needsRecheck } from "./identity"

const A = { compiler: "g++ 13.3.0", valgrind: "valgrind-3.22.0", imageDigest: "sha256:a" }
const B = { ...A, compiler: "g++ 14.2.0" }

describe("identityKey", () => {
  it("is equal for the same identity, different when any part changes", () => {
    expect(identityKey(A)).toBe(identityKey({ ...A }))
    expect(identityKey(A)).not.toBe(identityKey(B))
    expect(identityKey(A)).not.toBe(identityKey({ ...A, imageDigest: "sha256:b" }))
    expect(identityKey(A)).not.toBe(identityKey(null))
  })
})

describe("needsRecheck (#166)", () => {
  const passed = { fixturesStatus: "passed" as const, identity: A, recheckIdentity: null }

  it("a passed Version checked on another identity → yes; on this one → no", () => {
    expect(needsRecheck(passed, B)).toBe(true)
    expect(needsRecheck(passed, A)).toBe(false)
  })

  it("once queued for this identity it isn't queued again (one re-check per change)", () => {
    expect(needsRecheck({ ...passed, recheckIdentity: identityKey(B) }, B)).toBe(false)
  })

  it("the Runner went back to the identity it passed on, after a re-check for another → checked again", () => {
    expect(needsRecheck({ ...passed, recheckIdentity: identityKey(B) }, A)).toBe(true)
  })

  it("a Version whose Fixtures are pending or failed is never re-checked (its own check decides)", () => {
    expect(needsRecheck({ ...passed, fixturesStatus: "pending" }, B)).toBe(false)
    expect(needsRecheck({ ...passed, fixturesStatus: "failed" }, B)).toBe(false)
  })
})

describe("copyKeepsFixtures (#167)", () => {
  const source = { fixturesStatus: "passed" as const, recheckStatus: null, identity: A }

  it("passed on the identity the Runner reports now → kept passed", () => {
    expect(copyKeepsFixtures(source, A)).toBe(true)
  })

  it("another identity, the Runner unreachable, a re-check waiting or failed, or not passed → checked again", () => {
    expect(copyKeepsFixtures(source, B)).toBe(false)
    expect(copyKeepsFixtures(source, null)).toBe(false)
    expect(copyKeepsFixtures({ ...source, recheckStatus: "pending" }, A)).toBe(false)
    expect(copyKeepsFixtures({ ...source, recheckStatus: "failed" }, A)).toBe(false)
    expect(copyKeepsFixtures({ ...source, fixturesStatus: "pending" }, A)).toBe(false)
    expect(copyKeepsFixtures({ ...source, fixturesStatus: "failed" }, A)).toBe(false)
  })
})
