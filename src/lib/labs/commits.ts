// Commit counts of a GitHub send (#216, SPEC_GitHub_Grader §6.1 step 5): the
// commits up to the sent one, counted per member by the GitHub account GitHub
// ties to each (`author.id` against their GitHub Link) — never the `git config`
// name or email, which anyone can set. A commit GitHub ties to no account
// counts for no one (`unknown_author`); one by an account that isn't a member's
// counts for no one either. The one rule for a Student's own share of a
// checked result (`resultFor`): the Team's items plus their per-Student ones.
// Pure, client-safe.
import type { LabResult } from "./check"

/** `result_json.commits`: commits per member user id, and those GitHub tied to no account. */
export interface CommitTally {
  by_member: Record<string, number>
  unknown_author: number
}

/** A member and the GitHub account they linked (null: none). */
export interface CommitMember {
  userId: number
  githubId: number | null
}

/** Count `authors` (GitHub's account id per commit, null = none) per member — every member listed, 0 or more. */
export function tallyCommits(authors: (number | null)[], members: CommitMember[]): CommitTally {
  const by_member: Record<string, number> = {}
  const memberOf = new Map<number, number>()
  for (const m of members) {
    by_member[String(m.userId)] = 0
    if (m.githubId !== null) memberOf.set(m.githubId, m.userId)
  }
  let unknown_author = 0
  for (const author of authors) {
    if (author === null) {
      unknown_author++
      continue
    }
    const userId = memberOf.get(author)
    if (userId !== undefined) by_member[String(userId)]++
  }
  return { by_member, unknown_author }
}

/**
 * A checked result as it scores one Student: the Team's items plus their own
 * per-Student ones (#216) — a member not counted gets none of those. A result
 * with no per-Student items is returned as it is.
 */
export function resultFor(result: LabResult, userId: number): LabResult {
  if (!result.member_score) return result
  const own = result.member_score[String(userId)] ?? {}
  return {
    ...result,
    auto_score: { ...result.auto_score, ...own },
    auto_total: result.auto_total + Object.values(own).reduce((s, v) => s + v, 0),
  }
}
