// Personal AI Key (#173) — an Admin / Instructor's own Anthropic key. Checked
// with Anthropic before it is saved, stored encrypted, never sent back: every
// answer carries only the AiKeyStatus (last four characters).
import { NextRequest, NextResponse } from "next/server"
import { getDb } from "@/lib/db"
import { safeLog } from "@/lib/logs"
import { verifyAnthropicKey } from "@/lib/llm"
import { aiKeyStatus, encryptAiKey, keyLast4, parseAiKeyInput } from "@/lib/llm/ai-key"
import { clearAiKey, getStoredAiKey, setStoredAiKey } from "@/lib/users/repository"
import { aiKeyGate as gate } from "./gate"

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

  const last4 = keyLast4(apiKey)
  const db = getDb()
  // A new key keeps the AI Model picked (#176).
  await setStoredAiKey(db, g.user.id, { cipher: encryptAiKey(apiKey, g.secret), last4 })
  await safeLog(db, {
    actorId: g.user.id,
    actorEmail: g.user.email,
    action: "user.ai-key",
    targetId: g.user.id,
    targetEmail: g.user.email,
    detail: `ตั้ง key ส่วนตัว …${last4}`,
  })
  return NextResponse.json({ verified: check === "ok", aiKey: aiKeyStatus(await getStoredAiKey(db, g.user.id), g.secret) })
}

export async function DELETE(request: NextRequest) {
  const g = await gate(request)
  if (!g.ok) return g.response

  const db = getDb()
  // No Personal AI Key, no AI Model choice (#176): the pick goes with it.
  await clearAiKey(db, g.user.id)
  await safeLog(db, {
    actorId: g.user.id,
    actorEmail: g.user.email,
    action: "user.ai-key",
    targetId: g.user.id,
    targetEmail: g.user.email,
    detail: "ลบ key ส่วนตัว",
  })
  return NextResponse.json({ aiKey: aiKeyStatus(await getStoredAiKey(db, g.user.id), g.secret) })
}
