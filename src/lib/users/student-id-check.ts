import type { Queryable } from "@/lib/db"

export interface SharedStudentId {
  idCode: string
  users: { id: number; email: string }[]
}

/**
 * Before `schema.sql` adds the unique Student ID index to a database already in
 * use (same as scripts/migrate-027-unique-student-id.sql): store every ID trimmed, a blank one as none, then list the
 * IDs more than one User still shares. [] = safe to add the index. Real
 * Postgres only (btrim) — run by scripts/setup-db.ts, not by the app.
 */
export async function prepareUniqueStudentIds(db: Queryable): Promise<SharedStudentId[]> {
  const { rows: exists } = await db.query<{ t: string | null }>(
    `SELECT to_regclass('public.users')::text AS t`
  )
  if (!exists[0]?.t) return []

  await db.query(
    `UPDATE users SET id_code = NULLIF(btrim(id_code), '')
     WHERE id_code IS DISTINCT FROM NULLIF(btrim(id_code), '')`
  )
  const { rows } = await db.query<{ id_code: string; id: number; email: string }>(
    `SELECT id_code, id, email FROM users
     WHERE id_code IN (
       SELECT id_code FROM users WHERE id_code IS NOT NULL
       GROUP BY id_code HAVING COUNT(*) > 1
     )
     ORDER BY id_code, id`
  )
  const shared = new Map<string, SharedStudentId>()
  for (const r of rows) {
    const entry = shared.get(r.id_code) ?? { idCode: r.id_code, users: [] }
    entry.users.push({ id: r.id, email: r.email })
    shared.set(r.id_code, entry)
  }
  return [...shared.values()]
}
