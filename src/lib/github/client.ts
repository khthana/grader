// The GitHub client (ADR 0018). Every call to GitHub goes through this module,
// behind one test seam (`setTestGitHub`), so no test reaches GitHub.
// #209 needs only the sign-in exchange; later tickets add repository reads.
import type { GitHubAccount } from "./links"

export interface GitHubClient {
  /**
   * Exchange a sign-in `code` (from GitHub's redirect) for the account that
   * signed in. The OAuth token is used for this one read and then dropped —
   * it is never returned or stored. Rejects with `GitHubError`.
   */
  exchangeOAuthCode(code: string, redirectUri: string): Promise<GitHubAccount>
}

export class GitHubError extends Error {
  constructor(cause: string) {
    super(`ติดต่อ GitHub ไม่สำเร็จ (${cause})`)
    this.name = "GitHubError"
  }
}

/** The GitHub App's OAuth client, from the environment; null when not configured. */
export function githubOAuthConfig(): { clientId: string; clientSecret: string } | null {
  const clientId = process.env.GITHUB_CLIENT_ID
  const clientSecret = process.env.GITHUB_CLIENT_SECRET
  return clientId && clientSecret ? { clientId, clientSecret } : null
}

/** Where GitHub sends the browser back after signing in (register this on the App). */
export const githubCallbackUrl = () =>
  `${process.env.NEXTAUTH_URL ?? "http://localhost:3000"}/api/github/callback`

const TIMEOUT_MS = 10_000
const API_HEADERS = {
  Accept: "application/vnd.github+json",
  "X-GitHub-Api-Version": "2022-11-28",
  // GitHub refuses API requests without a User-Agent.
  "User-Agent": "CE-CodeClass",
}

export const httpGitHub: GitHubClient = {
  async exchangeOAuthCode(code, redirectUri) {
    const config = githubOAuthConfig()
    if (!config) throw new GitHubError("not configured")
    let token: string
    try {
      const res = await fetch("https://github.com/login/oauth/access_token", {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({
          client_id: config.clientId,
          client_secret: config.clientSecret,
          code,
          redirect_uri: redirectUri,
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      const body = (await res.json().catch(() => null)) as { access_token?: string; error?: string } | null
      if (!res.ok || !body?.access_token) throw new GitHubError(body?.error ?? `HTTP ${res.status}`)
      token = body.access_token
    } catch (err) {
      throw err instanceof GitHubError ? err : new GitHubError(err instanceof Error ? err.message : String(err))
    }
    try {
      const res = await fetch("https://api.github.com/user", {
        headers: { ...API_HEADERS, Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      const user = (await res.json().catch(() => null)) as { id?: unknown; login?: unknown } | null
      if (!res.ok || typeof user?.id !== "number" || typeof user.login !== "string") {
        throw new GitHubError(`user HTTP ${res.status}`)
      }
      return { id: user.id, login: user.login }
    } catch (err) {
      throw err instanceof GitHubError ? err : new GitHubError(err instanceof Error ? err.message : String(err))
    }
  },
}

let testGitHub: GitHubClient | null = null
/** Route-level seam, like `setTestRunner`: tests inject a fake GitHub; null restores the real one. */
export function setTestGitHub(client: GitHubClient | null): void {
  testGitHub = client
}
export function getGitHub(): GitHubClient {
  return testGitHub ?? httpGitHub
}
