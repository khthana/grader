import { describe, it, expect } from "vitest"
import { CHANGED_OPENS_WARNING, compareToolchain, toolchainOpenCheck, toolchainState } from "./toolchain"
import type { VerifierToolchain } from "./verifier"

const V: VerifierToolchain = {
  compiler: "g++ (Ubuntu 13.3.0-6ubuntu2~24.04.1) 13.3.0",
  valgrind: "valgrind-3.22.0",
  imageDigest: "ubuntu:24.04@sha256:aaa g++-13=13.3.0",
}
const SEEN_AT = "2026-12-02T03:04:00.000Z"

describe("compareToolchain — a Version's verified toolchain against an identity (#179)", () => {
  it.each<[string, VerifierToolchain | null, VerifierToolchain | null, ReturnType<typeof compareToolchain>]>([
    ["the same", V, { ...V }, "same"],
    ["another image only", V, { ...V, imageDigest: "ubuntu:24.04@sha256:bbb g++-13=13.3.0" }, "digest-only"],
    ["another compiler", V, { ...V, compiler: "g++ (Ubuntu 14.2.0) 14.2.0" }, "changed"],
    ["another Valgrind", V, { ...V, valgrind: "valgrind-3.24.0" }, "changed"],
    ["no identity", V, null, "unknown"],
    ["a Version with no toolchain", null, V, "unknown"],
  ])("%s → %s", (_, version, identity, expected) => {
    expect(compareToolchain(version, identity)).toBe(expected)
  })
})

describe("toolchainOpenCheck — opening a Sitting (#179, change doc §2.2)", () => {
  const live = (identity: VerifierToolchain) => ({ live: identity, seen: null })
  const down = (seen: { identity: VerifierToolchain; at: string } | null) => ({ live: null, seen })

  it("opens with nothing to say when the toolchain is the same", () => {
    expect(toolchainOpenCheck("passed", V, live(V))).toEqual({ refused: false, warning: null })
  })

  it("refuses when the live compiler or Valgrind differs (test 7)", () => {
    expect(toolchainOpenCheck("passed", V, live({ ...V, compiler: "g++ 14" }))).toMatchObject({ refused: true })
    expect(toolchainOpenCheck("passed", V, live({ ...V, valgrind: "valgrind-3.24.0" }))).toMatchObject({ refused: true })
    // A kind whose change only warns (the Exit Ticket, #196 — X7).
    expect(toolchainOpenCheck("passed", V, live({ ...V, compiler: "g++ 14" }), false)).toEqual({
      refused: false,
      warning: CHANGED_OPENS_WARNING,
    })
  })

  it("opens with a warning when only the image differs (test 8)", () => {
    const check = toolchainOpenCheck("passed", V, live({ ...V, imageDigest: "other" }))
    expect(check).toMatchObject({ refused: false, warning: expect.stringContaining("image") })
  })

  it("the Verifier down: compares with the last seen identity (tests 9, 10)", () => {
    const same = toolchainOpenCheck("passed", V, down({ identity: V, at: SEEN_AT }))
    expect(same).toMatchObject({ refused: false, warning: expect.stringContaining("ใช้ข้อมูลล่าสุดเมื่อ") })
    expect(toolchainOpenCheck("passed", V, down({ identity: { ...V, compiler: "g++ 14" }, at: SEEN_AT }))).toMatchObject({
      refused: true,
    })
  })

  it("the Verifier down and nothing ever seen: opens with a warning", () => {
    expect(toolchainOpenCheck("passed", V, down(null))).toEqual({
      refused: false,
      warning: "ตรวจรุ่นเครื่องมือไม่ได้ (ติดต่อ Verifier ไม่ได้)",
    })
  })

  it("a passed Version with no stored toolchain opens with a warning", () => {
    expect(toolchainOpenCheck("passed", null, live(V))).toMatchObject({ refused: false, warning: expect.stringContaining("ไม่มีข้อมูลรุ่น") })
  })

  it("asks nothing of a Version with nothing to verify, or one whose own status already decides", () => {
    for (const status of ["not-needed", "failed", "pending"] as const) {
      expect(toolchainOpenCheck(status, V, live({ ...V, compiler: "g++ 14" }))).toEqual({ refused: false, warning: null })
    }
  })
})

describe("toolchainState — the badge on the quiz list and page, from the last seen identity", () => {
  it.each<[string, Parameters<typeof toolchainState>, ReturnType<typeof toolchainState>]>([
    ["passed, compiler changed", ["passed", V, { ...V, compiler: "g++ 14" }], "changed"],
    ["passed, image only", ["passed", V, { ...V, imageDigest: "x" }], "digest-only"],
    ["passed, same", ["passed", V, V], null],
    ["passed, nothing seen", ["passed", V, null], null],
    ["not-needed", ["not-needed", null, { ...V, compiler: "g++ 14" }], null],
    ["failed", ["failed", V, { ...V, compiler: "g++ 14" }], null],
  ])("%s → %s", (_, args, expected) => {
    expect(toolchainState(...args)).toBe(expected)
  })
})
