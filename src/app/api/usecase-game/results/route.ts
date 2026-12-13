import { NextResponse, type NextRequest } from "next/server"
import { getDb } from "@/lib/db"
import { getCourseByKey } from "@/lib/courses/repository"
import { resolveAccessToCourse } from "@/lib/courses/course-access"
import { isFeatureOn } from "@/lib/courses/features"
import { resolveActiveUser } from "@/lib/session-user"
import { verifyGameToken, type GameTokenHolder } from "@/lib/usecase-game/token"
import { parseCheckRecord } from "@/lib/usecase-game/check-record"
import { saveGameCheck } from "@/lib/usecase-game/repository"

// A check from the Use Case Game (#12). The static game has no session: it
// sends the game token as `Authorization: Bearer`, and that token alone says
// who and which course — the session cookie is never read here, and a body
// naming another Student or course is refused.

const MAX_BODY_BYTES = 64 * 1024

const error = (status: number, message: string) => NextResponse.json({ error: message }, { status })

function bearerToken(request: NextRequest): string | null {
  const match = /^Bearer (\S+)$/.exec(request.headers.get("authorization") ?? "")
  return match ? match[1] : null
}

// The contract has no email or course; if a body brings one anyway, it must be the token's.
function claimsSomeoneElse(body: Record<string, unknown>, holder: GameTokenHolder): boolean {
  if ("email" in body && body.email !== holder.email) return true
  if (!("courseKey" in body)) return false
  const c = body.courseKey as Record<string, unknown> | null
  const { code, year, semester } = holder.course
  return !c || c.code !== code || c.year !== year || c.semester !== semester
}

export async function POST(request: NextRequest) {
  const token = bearerToken(request)
  const holder = token ? verifyGameToken(token) : null
  if (!holder) return error(401, "Not authenticated")

  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) return error(413, "Too large")
  const text = await request.text()
  if (Buffer.byteLength(text) > MAX_BODY_BYTES) return error(413, "Too large")
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    return error(400, "Invalid JSON")
  }
  if (typeof body === "object" && body !== null && claimsSomeoneElse(body as Record<string, unknown>, holder)) {
    return error(403, "Forbidden")
  }

  const db = getDb()
  const course = await getCourseByKey(db, holder.course)
  if (!course || !isFeatureOn(course, "usecase-game")) return error(404, "Not found")

  // Still a member now, not just when the token was issued: an account switched
  // off or taken off the roster can't keep sending for 8 hours.
  const user = await resolveActiveUser(holder.email)
  if (!user || !(await resolveAccessToCourse(db, user, course))) return error(403, "Forbidden")

  const record = parseCheckRecord(body)
  if (!record) return error(400, "Invalid check")

  const stored = await saveGameCheck(db, course, user.id, record)
  return NextResponse.json({ stored })
}
