import { purposeKey, readSignedToken, signToken } from "@/lib/signed-token"
import type { CourseKey } from "@/lib/courses/types"

// The Use Case Game token (#12): lets the static game send the checks of one
// Student in one course, and nothing else. Signed with a key derived for this
// purpose, so it never verifies as a session (and a session never as this);
// the purpose is also carried and checked. The game reads `email` from the
// payload only to keep its local progress apart — the LMS trusts the signature.

export const GAME_TOKEN_PURPOSE = "usecase-game"
export const GAME_TOKEN_DURATION_MS = 8 * 60 * 60 * 1000

const KEY = purposeKey(GAME_TOKEN_PURPOSE)

interface GameTokenPayload {
  email: string
  courseKey: CourseKey
  purpose: typeof GAME_TOKEN_PURPOSE
  exp: number
}

export interface GameTokenHolder {
  email: string
  course: CourseKey
}

export function createGameToken(holder: GameTokenHolder, now = Date.now()): string {
  const { code, year, semester } = holder.course
  const payload: GameTokenPayload = {
    email: holder.email,
    courseKey: { code, year, semester },
    purpose: GAME_TOKEN_PURPOSE,
    exp: now + GAME_TOKEN_DURATION_MS,
  }
  return signToken(KEY, payload)
}

/** Who and which course a valid, unexpired game token is for; null otherwise. */
export function verifyGameToken(token: string, now = Date.now()): GameTokenHolder | null {
  const p = readSignedToken(KEY, token) as Partial<GameTokenPayload> | null
  if (!p || typeof p !== "object" || p.purpose !== GAME_TOKEN_PURPOSE) return null
  if (typeof p.exp !== "number" || p.exp < now) return null
  const c = p.courseKey
  if (typeof p.email !== "string" || !c || typeof c.code !== "string") return null
  if (!Number.isInteger(c.year) || !Number.isInteger(c.semester)) return null
  return { email: p.email, course: { code: c.code, year: c.year, semester: c.semester } }
}
