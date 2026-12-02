// AI Model (#176) — the fixed list a person with a Personal AI Key picks from,
// cheapest first. Client-safe: the profile's select reads it too.
export interface AiModel {
  id: string
  label: string
  note: string
}

export const AI_MODELS: readonly AiModel[] = [
  { id: "claude-haiku-5-5", label: "Haiku 5.5", note: "เร็ว ประหยัดที่สุด — พอสำหรับโจทย์ทั่วไป" },
  { id: "claude-sonnet-5-5", label: "Sonnet 5.5", note: "สมดุลระหว่างคุณภาพกับค่าใช้จ่าย" },
  { id: "claude-opus-5-5", label: "Opus 5.5", note: "คุณภาพสูงสุด แพงที่สุด — โจทย์ยากหรือซับซ้อน" },
]

// The system default when LLM_MODEL is unset — the cheapest listed.
export const DEFAULT_AI_MODEL = AI_MODELS[0].id

export function isAiModel(id: unknown): id is string {
  return typeof id === "string" && AI_MODELS.some((m) => m.id === id)
}

// A stored pick counts only while it is still listed; else null (the default).
export function listedPick(model: string | null | undefined): string | null {
  return isAiModel(model) ? model : null
}

// The body of PUT /api/profile/ai-model: a listed id, or null = the default.
export function parseAiModelInput(raw: unknown): { ok: true; model: string | null } | { ok: false; error: string } {
  if (raw === null) return { ok: true, model: null }
  return isAiModel(raw) ? { ok: true, model: raw } : { ok: false, error: "ไม่มี AI Model นี้ในรายการ" }
}

export function aiModelLabel(id: string): string {
  return AI_MODELS.find((m) => m.id === id)?.label ?? id
}
