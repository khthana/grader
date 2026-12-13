import { describe, it, expect } from "vitest"
import { createSessionToken, verifySessionToken } from "@/lib/auth"
import { purposeKey, signToken } from "@/lib/signed-token"
import { createGameToken, verifyGameToken, GAME_TOKEN_PURPOSE } from "./token"

const COURSE = { code: "01076103", year: 2569, semester: 2 }
const ANNA = { email: "anna@kmitl.ac.th", course: COURSE }

describe("Use Case Game token", () => {
  it("round-trips the email and the course it was made for", () => {
    expect(verifyGameToken(createGameToken(ANNA))).toEqual({ email: "anna@kmitl.ac.th", course: COURSE })
  })

  it("is never accepted as a session — the session check refuses it", () => {
    expect(verifySessionToken(createGameToken(ANNA))).toBeNull()
  })

  it("a session token is never accepted as a game token", () => {
    expect(verifyGameToken(createSessionToken({ email: "anna@kmitl.ac.th", name: "Anna" }))).toBeNull()
  })

  it("expires after 8 hours", () => {
    const issued = Date.UTC(2026, 11, 14, 8, 0)
    const token = createGameToken(ANNA, issued)
    expect(verifyGameToken(token, issued + 8 * 3_600_000 - 1)).not.toBeNull()
    expect(verifyGameToken(token, issued + 8 * 3_600_000 + 1)).toBeNull()
  })

  it("rejects a tampered signature or a swapped payload", () => {
    const [data, sig] = createGameToken(ANNA).split(".")
    expect(verifyGameToken(`${data}.${"x".repeat(sig.length)}`)).toBeNull()
    const evil = Buffer.from(
      JSON.stringify({ email: "evil@kmitl.ac.th", courseKey: COURSE, purpose: GAME_TOKEN_PURPOSE, exp: Date.now() + 1000 })
    ).toString("base64url")
    expect(verifyGameToken(`${evil}.${sig}`)).toBeNull()
    expect(verifyGameToken("")).toBeNull()
    expect(verifyGameToken("no-dot")).toBeNull()
  })

  it("rejects a token signed with the game key but made for another purpose", () => {
    const other = createGameToken(ANNA).split(".")[0]
    const payload = JSON.parse(Buffer.from(other, "base64url").toString("utf8"))
    // Even a correctly signed payload is refused when its purpose is not the game's.
    const forged = signToken(purposeKey(GAME_TOKEN_PURPOSE), { ...payload, purpose: "session" })
    expect(verifyGameToken(forged)).toBeNull()
  })
})

