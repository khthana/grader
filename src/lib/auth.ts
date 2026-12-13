import { readSignedToken, signToken, SESSION_KEY } from "./signed-token"

// Who is signed in, nothing more: everything else (picture, roles, active) is
// read from the database by email (session-user.ts). A browser silently drops
// a cookie over ~4 KB, so an uploaded avatar (base64) must never ride in it.
export interface SessionPayload {
  email: string
  name: string
  exp: number
}

const SESSION_DURATION_MS = 8 * 60 * 60 * 1000 // 8 hours

// Where a page sends a request whose signed cookie no longer maps to an active
// account (deactivated or deleted — #75). The proxy lets this through despite
// the cookie (a bare /login would bounce back to the app and loop) and clears
// the dead cookie. Every server-side "not signed in" redirect must use it.
export const SESSION_ENDED_ERROR = "session_ended"
export const SESSION_ENDED_PATH = `/login?error=${SESSION_ENDED_ERROR}`

// Security flags shared by every auth cookie (session, impersonator,
// oauth_state) so they can't drift apart; each adds its own path + lifetime.
export const SECURE_COOKIE_BASE = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
}

// Cookie options for the `session` cookie (and the `impersonator` cookie that
// holds a saved Admin session). One copy, so every issuer agrees on scope and
// lifetime; logout reuses it with maxAge 0.
export const SESSION_COOKIE_OPTIONS = {
  ...SECURE_COOKIE_BASE,
  path: "/",
  maxAge: SESSION_DURATION_MS / 1000,
}

// What setting / clearing the auth cookies needs of a response.
interface CookieJar {
  cookies: { set(name: string, value: string, options: typeof SESSION_COOKIE_OPTIONS): unknown }
}

const EXPIRED = { ...SESSION_COOKIE_OPTIONS, maxAge: 0 }

// Sign someone in. A saved Admin session (`impersonator`) left in this browser
// is dropped: otherwise "exit impersonation" would hand it to whoever signs in
// next.
export function startSession(res: CookieJar, token: string) {
  res.cookies.set("session", token, SESSION_COOKIE_OPTIONS)
  res.cookies.set("impersonator", "", EXPIRED)
}

// Sign out (logout, a dead session): both the session and any saved Admin
// session go, so the next person on this browser can't exit into it.
export function endSession(res: CookieJar) {
  res.cookies.set("session", "", EXPIRED)
  res.cookies.set("impersonator", "", EXPIRED)
}
export function createSessionToken(payload: { email: string; name: string }) {
  const session: SessionPayload = {
    email: payload.email,
    name: payload.name,
    exp: Date.now() + SESSION_DURATION_MS,
  }
  return signToken(SESSION_KEY, session)
}

export function verifySessionToken(token: string): SessionPayload | null {
  const payload = readSignedToken(SESSION_KEY, token) as SessionPayload | null
  if (!payload || typeof payload.exp !== "number" || payload.exp < Date.now()) return null
  return payload
}
