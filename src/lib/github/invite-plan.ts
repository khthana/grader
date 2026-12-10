// Who to invite into the course's GitHub organization (#210, ADR 0018) — the
// pure planning step of scripts/github-invite.ts, which the instructor runs on
// their own machine through `gh`. GitHub usernames are case-insensitive, so
// every comparison is too; running the script again only sends what is left.

export interface InvitePlan {
  /** Send an invitation to these. */
  invite: string[]
  /** Already in the organization. */
  members: string[]
  /** Already invited, not yet accepted. */
  pending: string[]
  /** Lines that cannot be a GitHub username — reported, never sent. */
  invalid: string[]
}

// GitHub's rule: 1–39 letters, digits or single hyphens, not starting or
// ending with a hyphen.
const USERNAME = /^[A-Za-z0-9](?:-?[A-Za-z0-9]){0,38}$/

/** The downloaded file: one username per line; blank lines, `#` comments and a leading `@` are allowed. */
export function parseUsernameList(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/^@/, ""))
    .filter((line) => line !== "" && !line.startsWith("#"))
}

export function planInvites(wanted: readonly string[], members: readonly string[], pending: readonly string[]): InvitePlan {
  const memberSet = new Set(members.map((m) => m.toLowerCase()))
  const pendingSet = new Set(pending.map((p) => p.toLowerCase()))
  const seen = new Set<string>()
  const plan: InvitePlan = { invite: [], members: [], pending: [], invalid: [] }
  for (const name of wanted) {
    const key = name.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    if (!USERNAME.test(name)) plan.invalid.push(name)
    else if (memberSet.has(key)) plan.members.push(name)
    else if (pendingSet.has(key)) plan.pending.push(name)
    else plan.invite.push(name)
  }
  return plan
}
