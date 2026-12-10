// The GitHub client (ADR 0018). Every call to GitHub goes through this module,
// behind one test seam (`setTestGitHub`), so no test reaches GitHub.
// Sign-in exchange (#209) uses the App's OAuth client; repository reads (#212 on)
// use a short-lived installation token of the App on the Course's organization.
import { createSign } from "node:crypto"
import type { GitHubAccount } from "./links"

/** A repository as GitHub names it: its fixed number survives a rename. */
export interface GitHubRepository {
  id: number
  owner: string
  name: string
}

export interface GitHubClient {
  /**
   * Exchange a sign-in `code` (from GitHub's redirect) for the account that
   * signed in. The OAuth token is used for this one read and then dropped —
   * it is never returned or stored. Rejects with `GitHubError`.
   */
  exchangeOAuthCode(code: string, redirectUri: string): Promise<GitHubAccount>
  /** The repository, when the App's installation can read it; null when it cannot (or it does not exist). */
  getRepository(owner: string, name: string): Promise<GitHubRepository | null>
  /** Whether this GitHub user can reach the repository (collaborator, org owner or team access). */
  hasRepositoryAccess(owner: string, name: string, login: string): Promise<boolean>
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

/** The Course's GitHub organization (ADR 0018); null when not configured. */
export const githubOrg = (): string | null => process.env.GITHUB_ORG?.trim() || null

/** The GitHub App's id and private key (PEM; `\\n` in `.env` stands for a newline); null when not configured. */
function githubAppConfig(): { appId: string; privateKey: string } | null {
  const appId = process.env.GITHUB_APP_ID?.trim()
  const privateKey = process.env.GITHUB_APP_PRIVATE_KEY?.replace(/\\n/g, "\n")
  return appId && privateKey ? { appId, privateKey } : null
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

const b64url = (data: string | Buffer) => Buffer.from(data).toString("base64url")

/** The App's own JWT (RS256, 9 minutes) — used only to get an installation token. */
function appJwt(appId: string, privateKey: string): string {
  const now = Math.floor(Date.now() / 1000)
  const unsigned = `${b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64url(
    JSON.stringify({ iat: now - 60, exp: now + 9 * 60, iss: appId })
  )}`
  const signature = createSign("RSA-SHA256").update(unsigned).sign(privateKey)
  return `${unsigned}.${b64url(signature)}`
}

let cachedToken: { org: string; token: string; expiresAt: number } | null = null

/** A short-lived installation token for the App on the organization, reused until 5 minutes before it expires. */
async function installationToken(): Promise<string> {
  const app = githubAppConfig()
  const org = githubOrg()
  if (!app || !org) throw new GitHubError("GitHub App not configured")
  if (cachedToken && cachedToken.org === org && cachedToken.expiresAt - 5 * 60_000 > Date.now()) return cachedToken.token
  const headers = { ...API_HEADERS, Authorization: `Bearer ${appJwt(app.appId, app.privateKey)}` }
  const inst = await fetch(`https://api.github.com/orgs/${encodeURIComponent(org)}/installation`, {
    headers,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  const instBody = (await inst.json().catch(() => null)) as { id?: unknown } | null
  if (!inst.ok || typeof instBody?.id !== "number") throw new GitHubError(`installation HTTP ${inst.status}`)
  const res = await fetch(`https://api.github.com/app/installations/${instBody.id}/access_tokens`, {
    method: "POST",
    headers,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  const body = (await res.json().catch(() => null)) as { token?: unknown; expires_at?: unknown } | null
  if (!res.ok || typeof body?.token !== "string") throw new GitHubError(`token HTTP ${res.status}`)
  const expiresAt = typeof body.expires_at === "string" ? Date.parse(body.expires_at) : Date.now() + 30 * 60_000
  cachedToken = { org, token: body.token, expiresAt }
  return body.token
}

/** A GET with the installation token; any failure to reach GitHub is a GitHubError. */
async function appGet(path: string): Promise<Response> {
  try {
    const token = await installationToken()
    return await fetch(`https://api.github.com${path}`, {
      headers: { ...API_HEADERS, Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch (err) {
    throw err instanceof GitHubError ? err : new GitHubError(err instanceof Error ? err.message : String(err))
  }
}

const repoPath = (owner: string, name: string) => `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`

export const httpGitHub: GitHubClient = {
  async getRepository(owner, name) {
    const res = await appGet(repoPath(owner, name))
    if (res.status === 404) return null
    const body = (await res.json().catch(() => null)) as { id?: unknown; name?: unknown; owner?: { login?: unknown } } | null
    if (!res.ok || typeof body?.id !== "number" || typeof body.name !== "string" || typeof body.owner?.login !== "string") {
      throw new GitHubError(`repository HTTP ${res.status}`)
    }
    return { id: body.id, owner: body.owner.login, name: body.name }
  },

  async hasRepositoryAccess(owner, name, login) {
    const res = await appGet(`${repoPath(owner, name)}/collaborators/${encodeURIComponent(login)}`)
    if (res.status === 204) return true
    if (res.status === 404) return false
    throw new GitHubError(`collaborator HTTP ${res.status}`)
  },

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
