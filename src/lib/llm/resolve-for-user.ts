// Which key a person's AI generation uses right now — the one call the generate
// route and the problem pages' dot share (#173–#175), so they can't disagree.
import type { Queryable } from "@/lib/db"
import { getStoredAiKey } from "@/lib/users/repository"
import { aiKeyConfig, resolveAiKey, type ResolvedAiKey } from "./ai-key"

export async function resolveAiKeyForUser(
  db: Queryable,
  userId: number,
  impersonating: boolean,
): Promise<ResolvedAiKey> {
  const { secret, systemKey, model } = aiKeyConfig()
  return resolveAiKey({ stored: await getStoredAiKey(db, userId), secret, systemKey, model, impersonating })
}
