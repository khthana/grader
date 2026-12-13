import { createHmac, timingSafeEqual } from "crypto"

// HMAC-SHA256 signed tokens: `<base64url JSON payload>.<base64url signature>`.
// The session cookie (auth.ts) signs with SESSION_SECRET itself; any other
// token signs with a key derived from it by purpose (`purposeKey`), so a token
// made for one purpose never verifies as another — a Use Case Game token is
// never a session (#12).

const SESSION_SECRET = process.env.SESSION_SECRET || "dev-session-secret"

export type SigningKey = string | Buffer

/** The session cookie's key. */
export const SESSION_KEY: SigningKey = SESSION_SECRET

/** A key for tokens of one purpose, derived from SESSION_SECRET — never equal to the session's. */
export function purposeKey(purpose: string): SigningKey {
  return createHmac("sha256", SESSION_SECRET).update(`purpose:${purpose}`).digest()
}

const signature = (key: SigningKey, data: string) => createHmac("sha256", key).update(data).digest("base64url")

export function signToken(key: SigningKey, payload: object): string {
  const data = Buffer.from(JSON.stringify(payload)).toString("base64url")
  return `${data}.${signature(key, data)}`
}

/** The payload of a token signed with `key`, or null when the signature or the JSON is bad. Checks nothing else. */
export function readSignedToken(key: SigningKey, token: string): unknown {
  const [data, sig] = token.split(".")
  if (!data || !sig) return null
  const given = Buffer.from(sig)
  const expected = Buffer.from(signature(key, data))
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
  try {
    return JSON.parse(Buffer.from(data, "base64url").toString("utf8"))
  } catch {
    return null
  }
}
