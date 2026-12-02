// The Last Seen Runner Identity (#179, CONTEXT): the toolchain the system last
// read from the Verifier / Runner, with when. Written whenever something reads
// it — the lab-worker's `/health` (every ~30 s), opening a Graded Quiz Sitting,
// a verify that got a reply — and read where the Verifier can't or shouldn't be
// asked: opening a Sitting while it is down, the quiz pages' badges.
import type { Queryable } from "@/lib/db"
import type { SeenIdentity } from "@/lib/graded-quizzes/toolchain"
import type { VerifierToolchain } from "@/lib/graded-quizzes/verifier"

/** A reading this recent of the same identity isn't written again (the worker asks every 2 s). */
const REWRITE_AFTER_MS = 30_000

interface SeenRow {
  compiler: string | null
  valgrind: string | null
  image_digest: string | null
  seen_at: Date | string
}

export async function getSeenIdentity(db: Queryable): Promise<SeenIdentity | null> {
  const { rows } = await db.query<SeenRow>(
    `SELECT compiler, valgrind, image_digest, seen_at FROM runner_identity_seen WHERE id = 1`
  )
  const r = rows[0]
  if (!r) return null
  return {
    identity: { compiler: r.compiler, valgrind: r.valgrind, imageDigest: r.image_digest },
    at: new Date(r.seen_at).toISOString(),
  }
}

/** Just the identity last seen (null = never), for comparing. */
export async function getSeenToolchain(db: Queryable): Promise<VerifierToolchain | null> {
  return (await getSeenIdentity(db))?.identity ?? null
}

const sameIdentity = (a: VerifierToolchain, b: VerifierToolchain) =>
  a.compiler === b.compiler && a.valgrind === b.valgrind && a.imageDigest === b.imageDigest

/** Remember `identity` as seen at `now`. */
export async function recordSeenIdentity(db: Queryable, identity: VerifierToolchain, now: Date): Promise<void> {
  const stored = await getSeenIdentity(db)
  if (stored && sameIdentity(stored.identity, identity) && now.getTime() - Date.parse(stored.at) < REWRITE_AFTER_MS) return
  const values = [identity.compiler, identity.valgrind, identity.imageDigest, now]
  const { rows } = await db.query(
    `UPDATE runner_identity_seen SET compiler = $1, valgrind = $2, image_digest = $3, seen_at = $4 WHERE id = 1 RETURNING id`,
    values
  )
  if (rows.length === 0) {
    try {
      await db.query(
        `INSERT INTO runner_identity_seen (id, compiler, valgrind, image_digest, seen_at) VALUES (1, $1, $2, $3, $4)`,
        values
      )
    } catch (err) {
      // Another reader wrote the first row meanwhile (the worker and a route at once): theirs stands.
      if ((err as { code?: string }).code !== "23505") throw err
    }
  }
}
