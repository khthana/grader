// Personal AI Key (#173) — an Admin / Instructor's own Anthropic key. Checked
// with Anthropic before it is saved, stored encrypted, never sent back: every
// answer carries only the AiKeyStatus (last four characters).
import { NextRequest, NextResponse } from "next/server"
import { getUserFromRequest, isImpersonatingRequest } from "@/lib/auth-guard"
import { getDb } from "@/lib/db"
import { safeLog } from "@/lib/logs"
import { verifyAnthropicKey } from "@/lib/llm"
import { aiKeyConfig, aiKeyStatus, canHavePersonalAiKey, encryptAiKey, keyLast4, parseAiKeyInput } from "@/lib/llm/ai-key"
import { setStoredAiKey } from "@/lib/users/repository"
import type { UserWithRoles } from "@/lib/users/repository"

type Gate = { ok: true; user: UserWithRoles; secret: Buffer } | { ok: false; response: NextResponse }

async function gate(request: NextRequest): Promise<Gate> {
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
        { error: "แก้ key ส่วนตัวไม่ได้ระหว่างสวมสิทธิ์", reason: "impersonating" },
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

export async function PUT(request: NextRequest) {
  const g = await gate(request)
  if (!g.ok) return g.response

  const body = (await request.json().catch(() => null)) as { apiKey?: unknown } | null
  const input = parseAiKeyInput(body?.apiKey)
  if (!input.ok) return NextResponse.json({ errors: { apiKey: input.error } }, { status: 400 })
  const { apiKey } = input

  const check = await verifyAnthropicKey(apiKey)
  if (check === "rejected") {
    return NextResponse.json({ errors: { apiKey: "Anthropic ไม่รับ key นี้ — ตรวจว่าคัดลอกมาครบ" } }, { status: 400 })
  }

  const stored = { cipher: encryptAiKey(apiKey, g.secret), last4: keyLast4(apiKey) }
  const db = getDb()
  await setStoredAiKey(db, g.user.id, stored)
  await safeLog(db, {
    actorId: g.user.id,
    actorEmail: g.user.email,
    action: "user.ai-key",
    targetId: g.user.id,
    targetEmail: g.user.email,
    detail: `ตั้ง key ส่วนตัว …${stored.last4}`,
  })
  return NextResponse.json({ verified: check === "ok", aiKey: aiKeyStatus(stored, g.secret) })
}

export async function DELETE(request: NextRequest) {
  const g = await gate(request)
  if (!g.ok) return g.response

  const cleared = { cipher: null, last4: null }
  const db = getDb()
  await setStoredAiKey(db, g.user.id, cleared)
  await safeLog(db, {
    actorId: g.user.id,
    actorEmail: g.user.email,
    action: "user.ai-key",
    targetId: g.user.id,
    targetEmail: g.user.email,
    detail: "ลบ key ส่วนตัว",
  })
  return NextResponse.json({ aiKey: aiKeyStatus(cleared, g.secret) })
}
