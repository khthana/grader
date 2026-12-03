// Who a Reset would take work from (#205): Full Names, sorted, each once.
import type { Queryable } from "@/lib/db"
import { fullName } from "@/lib/users/name"

/** The Full Names of these users (duplicates fine). */
export async function namesOfUsers(db: Queryable, userIds: number[]): Promise<string[]> {
  const ids = [...new Set(userIds)]
  if (ids.length === 0) return []
  // `id IN ($1::int, …)`, not `= ANY(…)`: pg-mem matches nothing for ANY on a primary key.
  const placeholders = ids.map((_, i) => `$${i + 1}::int`).join(", ")
  const { rows } = await db.query<{ title: string | null; name: string }>(
    `SELECT title_th AS title, name FROM users WHERE id IN (${placeholders}) ORDER BY name`,
    ids
  )
  return rows.map(fullName)
}
