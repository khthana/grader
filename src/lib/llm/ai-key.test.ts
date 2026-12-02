import { describe, expect, it } from "vitest"
import { randomBytes } from "node:crypto"
import {
  aiKeyConfig,
  aiKeyStatus,
  decryptAiKey,
  encryptAiKey,
  keyLast4,
  parseAiKeyInput,
  parseSecretsKey,
  resolveAiKey,
  type StoredAiKey,
} from "./ai-key"

const SECRET = randomBytes(32)
const OTHER = randomBytes(32)
const PERSONAL = "sk-ant-api03-personal-abcd"

function stored(plain: string, secret = SECRET, model: string | null = null): StoredAiKey {
  return { cipher: encryptAiKey(plain, secret), last4: keyLast4(plain), model }
}
const NONE: StoredAiKey = { cipher: null, last4: null, model: null }

describe("parseSecretsKey", () => {
  it("takes 32 bytes written as base64", () => {
    expect(parseSecretsKey(SECRET.toString("base64"))?.equals(SECRET)).toBe(true)
  })

  it.each([
    ["unset", undefined],
    ["blank", "  "],
    ["too short", randomBytes(16).toString("base64")],
    ["not base64", "not a key at all!!"],
  ])("%s → off", (_name, raw) => {
    expect(parseSecretsKey(raw)).toBeNull()
  })
})

describe("encryptAiKey / decryptAiKey", () => {
  it("round-trips, never holding the plaintext", () => {
    const cipher = encryptAiKey(PERSONAL, SECRET)
    expect(cipher).not.toContain(PERSONAL)
    expect(decryptAiKey(cipher, SECRET)).toBe(PERSONAL)
  })

  it("draws a fresh IV each time", () => {
    expect(encryptAiKey(PERSONAL, SECRET)).not.toBe(encryptAiKey(PERSONAL, SECRET))
  })

  it("a different secret, or a tampered value, reads as null", () => {
    const cipher = encryptAiKey(PERSONAL, SECRET)
    expect(decryptAiKey(cipher, OTHER)).toBeNull()
    expect(decryptAiKey(cipher.slice(0, -4) + "AAAA", SECRET)).toBeNull()
    expect(decryptAiKey("garbage", SECRET)).toBeNull()
  })
})

describe("keyLast4", () => {
  it("is the last four characters", () => {
    expect(keyLast4(PERSONAL)).toBe("abcd")
  })
})

describe("aiKeyStatus", () => {
  it.each([
    ["off without a secret", NONE, null, { enabled: false, hasKey: false, last4: null, unreadable: false, model: null, modelGone: false }],
    ["off, with a key stored — not unreadable, it opens again once the secret is back", stored(PERSONAL), null, { enabled: false, hasKey: false, last4: null, unreadable: false, model: null, modelGone: false }],
    ["no key", NONE, SECRET, { enabled: true, hasKey: false, last4: null, unreadable: false, model: null, modelGone: false }],
    ["a readable key", stored(PERSONAL), SECRET, { enabled: true, hasKey: true, last4: "abcd", unreadable: false, model: null, modelGone: false }],
    ["the secret changed", stored(PERSONAL, OTHER), SECRET, { enabled: true, hasKey: false, last4: null, unreadable: true, model: null, modelGone: false }],
  ])("%s", (_name, key, secret, expected) => {
    expect(aiKeyStatus(key, secret)).toEqual(expected)
  })

  it.each([
    ["a listed pick", stored(PERSONAL, SECRET, "claude-opus-5-5"), { model: "claude-opus-5-5", modelGone: false }],
    ["a pick no longer listed → gone, default meanwhile", stored(PERSONAL, SECRET, "claude-old-1"), { model: null, modelGone: true }],
    ["a pick but the key is unreadable → no choice", stored(PERSONAL, OTHER, "claude-opus-5-5"), { model: null, modelGone: false }],
  ])("AI Model (#176): %s", (_name, key, expected) => {
    expect(aiKeyStatus(key, SECRET)).toMatchObject(expected)
  })
})

describe("resolveAiKey — which key a request uses", () => {
  const MODEL = "system-model"
  it.each([
    ["Personal AI Key first", stored(PERSONAL), SECRET, "sys-key", { source: "personal", apiKey: PERSONAL, last4: "abcd" }],
    ["Personal AI Key with no System AI Key", stored(PERSONAL), SECRET, null, { source: "personal", apiKey: PERSONAL, last4: "abcd" }],
    ["no Personal AI Key → System AI Key", NONE, SECRET, "sys-key", { source: "system", apiKey: "sys-key", last4: null }],
    ["feature off → System AI Key", stored(PERSONAL), null, "sys-key", { source: "system", apiKey: "sys-key", last4: null }],
    ["unreadable → System AI Key", stored(PERSONAL, OTHER), SECRET, "sys-key", { source: "system", apiKey: "sys-key", last4: null }],
    ["nothing → none", NONE, SECRET, null, { source: "none", apiKey: null, last4: null }],
    ["unreadable and no System AI Key → none", stored(PERSONAL, OTHER), SECRET, null, { source: "none", apiKey: null, last4: null }],
  ])("%s", (_name, key, secret, systemKey, expected) => {
    expect(resolveAiKey({ stored: key, secret, systemKey, model: MODEL, impersonating: false })).toEqual({ ...expected, model: MODEL })
  })

  it.each([
    ["a readable key → System AI Key", stored(PERSONAL), SECRET, "sys-key", { source: "system", apiKey: "sys-key", last4: null }],
    ["a readable key, no System AI Key → none", stored(PERSONAL), SECRET, null, { source: "none", apiKey: null, last4: null }],
    ["unreadable → System AI Key", stored(PERSONAL, OTHER), SECRET, "sys-key", { source: "system", apiKey: "sys-key", last4: null }],
    ["feature off → System AI Key", stored(PERSONAL), null, "sys-key", { source: "system", apiKey: "sys-key", last4: null }],
    ["no key → System AI Key", NONE, SECRET, "sys-key", { source: "system", apiKey: "sys-key", last4: null }],
  ])("impersonating, %s — never personal (#174)", (_name, key, secret, systemKey, expected) => {
    expect(resolveAiKey({ stored: key, secret, systemKey, model: MODEL, impersonating: true })).toEqual({
      ...expected,
      model: MODEL,
    })
  })
})

describe("resolveAiKey — which AI Model (#176)", () => {
  const SYS = "system-model"
  const resolve = (key: StoredAiKey, impersonating = false) =>
    resolveAiKey({ stored: key, secret: SECRET, systemKey: "sys-key", model: SYS, impersonating }).model
  it.each([
    ["a Personal AI Key with a listed pick → the pick", stored(PERSONAL, SECRET, "claude-sonnet-5-5"), false, "claude-sonnet-5-5"],
    ["a Personal AI Key, no pick → the system default", stored(PERSONAL), false, SYS],
    ["a pick no longer listed → the system default", stored(PERSONAL, SECRET, "claude-old-1"), false, SYS],
    ["the System AI Key always uses the system default", stored(PERSONAL, OTHER, "claude-opus-5-5"), false, SYS],
    ["impersonating → the System AI Key's default, never the pick", stored(PERSONAL, SECRET, "claude-opus-5-5"), true, SYS],
  ])("%s", (_name, key, impersonating, model) => {
    expect(resolve(key, impersonating)).toBe(model)
  })
})

describe("aiKeyConfig", () => {
  it("defaults the model to Haiku 5.5", () => {
    expect(aiKeyConfig({}).model).toBe("claude-haiku-5-5")
    expect(aiKeyConfig({ LLM_MODEL: "x" }).model).toBe("x")
  })
})

describe("parseAiKeyInput", () => {
  it("trims a key", () => {
    expect(parseAiKeyInput("  sk-ant-abc  ")).toEqual({ ok: true, apiKey: "sk-ant-abc" })
  })
  it.each([
    [undefined, "กรุณาใส่ API key"],
    [42, "กรุณาใส่ API key"],
    ["   ", "กรุณาใส่ API key"],
    ["sk-ant abc", "API key ต้องไม่มีช่องว่าง"],
    ["k".repeat(301), "API key ยาวเกินไป"],
  ])("%j → %s", (raw, error) => {
    expect(parseAiKeyInput(raw)).toEqual({ ok: false, error })
  })
  it("300 characters is still fine", () => {
    expect(parseAiKeyInput("k".repeat(300)).ok).toBe(true)
  })
})
