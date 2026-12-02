// Who may write their own Personal AI Key / AI Model (#173, #174, #176): signed
// in, Admin or Instructor by full roles, not while impersonated, and only while
// USER_SECRETS_KEY is set. Shared by /api/profile/ai-key and /ai-model.
import { NextResponse, type NextRequest } from "next/server"
import { getUserFromRequest, isImpersonatingRequest } from "@/lib/auth-guard"
import { aiKeyConfig, canHavePersonalAiKey } from "@/lib/llm/ai-key"
import type { UserWithRoles } from "@/lib/users/repository"

export type AiKeyGate = { ok: true; user: UserWithRoles; secret: Buffer } | { ok: false; response: NextResponse }

export async function aiKeyGate(request: NextRequest): Promise<AiKeyGate> {
  const user = await getUserFromRequest(request)
  if (!user) return { ok: false, response: NextResponse.json({ error: "Not authenticated" }, { status: 401 }) }
  if (!canHavePersonalAiKey(user.roles)) {
    return { ok: false, response: NextResponse.json({ error: "Forbidden" }, { status: 403 }) }
  }
  // An Admin impersonating the owner may see the status, never change it (#174).
  if (isImpersonatingRequest(request)) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "แก้ key ส่วนตัวหรือ AI Model ไม่ได้ระหว่างสวมสิทธิ์", reason: "impersonating" },
        { status: 403 },
      ),
    }
  }
  const { secret } = aiKeyConfig()
  if (!secret) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "ผู้ดูแลระบบยังไม่ได้เปิดใช้ key ส่วนตัว", reason: "disabled" },
        { status: 409 },
      ),
    }
  }
  return { ok: true, user, secret }
}

