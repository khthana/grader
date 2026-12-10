// GitHub Link (CONTEXT, ADR 0018, #209): a Student's proven GitHub account.
// Only the account's fixed number and its username are kept — never a token.
// One account per user, one user per account; a linked Student cannot switch
// to another account by themselves (staff remove the link first).
import type { Queryable } from "@/lib/db"
import type { CourseKey } from "@/lib/courses/types"

export interface GitHubAccount {
  /** GitHub's fixed account number (never changes, unlike the username). */
  id: number
  login: string
}

export interface GitHubLink {
  userId: number
  githubId: number
  login: string
  linkedAt: Date
}

export type LinkResult = { ok: true } | { ok: false; reason: "taken" | "already-linked" }

interface LinkRow {
  user_id: number
  github_id: string | number
  github_login: string
  linked_at: Date
}

const COLS = "user_id, github_id, github_login, linked_at"

const toLink = (r: LinkRow): GitHubLink => ({
  userId: r.user_id,
  githubId: Number(r.github_id),
  login: r.github_login,
  linkedAt: new Date(r.linked_at),
})

export async function getGitHubLink(db: Queryable, userId: number): Promise<GitHubLink | null> {
  const { rows } = await db.query<LinkRow>(`SELECT ${COLS} FROM github_links WHERE user_id = $1::int`, [userId])
  return rows[0] ? toLink(rows[0]) : null
}

/**
 * Link `userId` to `account`. The same account again only refreshes its
 * username (GitHub lets people rename); another user's account is "taken";
 * a second account for a linked user is "already-linked".
 */
export async function linkGitHubAccount(db: Queryable, userId: number, account: GitHubAccount): Promise<LinkResult> {
  const { rows: owners } = await db.query<{ user_id: number }>(
    `SELECT user_id FROM github_links WHERE github_id = $1::bigint`,
    [account.id]
  )
  if (owners[0] && owners[0].user_id !== userId) return { ok: false, reason: "taken" }
  const current = await getGitHubLink(db, userId)
  if (current && current.githubId !== account.id) return { ok: false, reason: "already-linked" }
  if (current) {
    await db.query(`UPDATE github_links SET github_login = $2 WHERE user_id = $1::int`, [userId, account.login])
    return { ok: true }
  }
  try {
    await db.query(
      `INSERT INTO github_links (user_id, github_id, github_login) VALUES ($1::int, $2::bigint, $3)`,
      [userId, account.id, account.login]
    )
  } catch (err) {
    if ((err as { code?: string }).code !== "23505") throw err
    // A race with another sign-in for the same account or user: the unique keys decide.
    const again = await getGitHubLink(db, userId)
    return again?.githubId === account.id ? { ok: true } : { ok: false, reason: again ? "already-linked" : "taken" }
  }
  return { ok: true }
}

/** Remove a user's link; the removed link, or null when there was none. */
export async function removeGitHubLink(db: Queryable, userId: number): Promise<GitHubLink | null> {
  const link = await getGitHubLink(db, userId)
  if (!link) return null
  await db.query(`DELETE FROM github_links WHERE user_id = $1::int`, [userId])
  return link
}

/** userId → link, for the users that have one. */
export async function listGitHubLinks(db: Queryable, userIds: number[]): Promise<Map<number, GitHubLink>> {
  const links = new Map<number, GitHubLink>()
  if (userIds.length === 0) return links
  const placeholders = userIds.map((_, i) => `$${i + 1}::int`).join(", ")
  const { rows } = await db.query<LinkRow>(
    `SELECT ${COLS} FROM github_links WHERE user_id IN (${placeholders})`,
    userIds
  )
  for (const r of rows) links.set(r.user_id, toLink(r))
  return links
}

// The linked usernames of a course's enrolled Students (#210) — the list staff
// download to invite into the organization. Sorted case-insensitively.
export async function listCourseGitHubLogins(db: Queryable, key: CourseKey): Promise<string[]> {
  const { rows } = await db.query<{ github_login: string }>(
    `SELECT g.github_login
       FROM github_links g
       JOIN enrollments e ON e.user_id = g.user_id
      WHERE e.course_code = $1 AND e.course_year = $2::int AND e.course_semester = $3::int`,
    [key.code, key.year, key.semester]
  )
  return rows.map((r) => r.github_login).sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()))
}

// Who is offered the "ผูกบัญชี GitHub" button (ADR 0018): Students send
// Project Milestones from GitHub. Full roles — the profile is not course-scoped.
export function canLinkGitHub(roles: readonly string[]): boolean {
  return roles.includes("Student")
}
