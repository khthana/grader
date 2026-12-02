// The dot beside "สร้างด้วย AI" (#175) — which key a generation will use, as
// the page resolved it with the same rule the generate route uses. Client-safe:
// the badge holds the source + last four, never the key.
import type { ResolvedAiKey } from "./ai-key"

export interface AiKeyBadge {
  source: "personal" | "system"
  last4: string | null
}

// null = no key at all: no dot, and the button is hidden.
export function aiKeyBadgeOf(resolved: ResolvedAiKey): AiKeyBadge | null {
  if (resolved.source === "none") return null
  return { source: resolved.source, last4: resolved.source === "personal" ? resolved.last4 : null }
}

export function aiKeyBadgeLabel(badge: AiKeyBadge): string {
  if (badge.source === "system") return "ใช้ key ของระบบ"
  return badge.last4 ? `ใช้ key ส่วนตัว (…${badge.last4})` : "ใช้ key ส่วนตัว"
}
