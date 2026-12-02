// AI Model (#176) — which model "สร้างด้วย AI" runs on a person's own Personal
// AI Key; null = the system default. Only with a Personal AI Key.
import { NextRequest, NextResponse } from "next/server"
import { getDb } from "@/lib/db"
import { safeLog } from "@/lib/logs"
import { aiKeyStatus } from "@/lib/llm/ai-key"
import { aiModelLabel, parseAiModelInput } from "@/lib/llm/models"
import { getStoredAiKey, setAiModel } from "@/lib/users/repository"
import { aiKeyGate } from "../ai-key/gate"

export async function PUT(request: NextRequest) {
  const g = await aiKeyGate(request)
  if (!g.ok) return g.response

  const body = (await request.json().catch(() => null)) as { model?: unknown } | null
  const input = parseAiModelInput(body?.model)
  if (!input.ok) return NextResponse.json({ errors: { model: input.error } }, { status: 400 })
  const { model } = input

  const db = getDb()
  if (!aiKeyStatus(await getStoredAiKey(db, g.user.id), g.secret).hasKey) {
    return NextResponse.json({ error: "ต้องมี key ส่วนตัวก่อนจึงเลือก AI Model ได้", reason: "no-key" }, { status: 409 })
  }

  await setAiModel(db, g.user.id, model)
  await safeLog(db, {
    actorId: g.user.id,
    actorEmail: g.user.email,
    action: "user.ai-model",
    targetId: g.user.id,
    targetEmail: g.user.email,
    detail: model === null ? "ใช้ AI Model ค่าเริ่มต้น" : `เลือก AI Model: ${aiModelLabel(model)}`,
  })
  return NextResponse.json({ aiKey: aiKeyStatus(await getStoredAiKey(db, g.user.id), g.secret) })
}
