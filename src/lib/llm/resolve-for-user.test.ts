import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { randomBytes } from "node:crypto"
import { freshDb, setTestDb, type Queryable } from "@/lib/test-support/db"
import { createUser, setStoredAiKey } from "@/lib/users/repository"
import { encryptAiKey } from "./ai-key"
import { aiKeyBadgeOf } from "./ai-key-badge"
import { resolveAiKeyForUser } from "./resolve-for-user"

// The one call the generate route and the problem pages' dot share (#175).
describe("resolveAiKeyForUser", () => {
  const SECRET = randomBytes(32)
  let db: Queryable
  let userId: number

  beforeEach(async () => {
    db = freshDb()
    setTestDb(db)
    vi.stubEnv("USER_SECRETS_KEY", SECRET.toString("base64"))
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-sys")
    vi.stubEnv("LLM_API_KEY", "")
    userId = (await createUser(db, { email: "ins@kmitl.ac.th", name: "Ins" })).id
  })

  afterEach(() => {
    setTestDb(null)
    vi.unstubAllEnvs()
  })

  it("follows a key added and removed — green, then grey", async () => {
    expect(aiKeyBadgeOf(await resolveAiKeyForUser(db, userId, false))).toEqual({ source: "system", last4: null })
    await setStoredAiKey(db, userId, { cipher: encryptAiKey("sk-own-abcd", SECRET), last4: "abcd" })
    expect(aiKeyBadgeOf(await resolveAiKeyForUser(db, userId, false))).toEqual({ source: "personal", last4: "abcd" })
    await setStoredAiKey(db, userId, { cipher: null, last4: null })
    expect(aiKeyBadgeOf(await resolveAiKeyForUser(db, userId, false))).toEqual({ source: "system", last4: null })
  })

  it("impersonating → grey, as the generate route uses", async () => {
    await setStoredAiKey(db, userId, { cipher: encryptAiKey("sk-own-abcd", SECRET), last4: "abcd" })
    const resolved = await resolveAiKeyForUser(db, userId, true)
    expect(resolved.apiKey).toBe("sk-sys")
    expect(aiKeyBadgeOf(resolved)).toEqual({ source: "system", last4: null })
  })

  it("no key anywhere → no dot", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "")
    expect(aiKeyBadgeOf(await resolveAiKeyForUser(db, userId, false))).toBeNull()
  })
})
