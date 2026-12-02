import { describe, expect, it } from "vitest"
import { aiKeyBadgeLabel, aiKeyBadgeOf } from "./ai-key-badge"

describe("aiKeyBadgeOf — what the editor's dot shows (#175)", () => {
  it.each([
    ["personal", { source: "personal", apiKey: "sk-secret-abcd", last4: "abcd", model: "m" }, { source: "personal", last4: "abcd" }],
    ["system", { source: "system", apiKey: "sk-sys", last4: null, model: "m" }, { source: "system", last4: null }],
    ["none", { source: "none", apiKey: null, last4: null, model: "m" }, null],
  ] as const)("%s", (_name, resolved, expected) => {
    expect(aiKeyBadgeOf(resolved)).toEqual(expected)
  })

  it("never carries the key", () => {
    const badge = aiKeyBadgeOf({ source: "personal", apiKey: "sk-secret-abcd", last4: "abcd", model: "m" })
    expect(JSON.stringify(badge)).not.toContain("sk-secret")
  })
})

describe("aiKeyBadgeLabel — the tooltip, so colour isn't the only signal", () => {
  it("names the Personal AI Key with its last four", () => {
    expect(aiKeyBadgeLabel({ source: "personal", last4: "abcd" })).toBe("ใช้ key ส่วนตัว (…abcd)")
  })
  it("no brackets when the last four aren't known", () => {
    expect(aiKeyBadgeLabel({ source: "personal", last4: null })).toBe("ใช้ key ส่วนตัว")
  })
  it("names the System AI Key", () => {
    expect(aiKeyBadgeLabel({ source: "system", last4: null })).toBe("ใช้ key ของระบบ")
  })
})
