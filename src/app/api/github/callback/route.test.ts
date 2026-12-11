import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { NextRequest } from "next/server"
import { GET } from "./route"
import { GET as START } from "../link/route"
import { createUser } from "@/lib/users/repository"
import { freshDb, setTestDb, sessionFor, type Queryable } from "@/lib/test-support/db"
import { createSessionToken } from "@/lib/auth"
import { GITHUB_OAUTH_STATE_COOKIE } from "@/lib/oauth-state"
import { setTestGitHub, GitHubError, type GitHubClient } from "@/lib/github/client"
import { getGitHubLink, linkGitHubAccount } from "@/lib/github/links"
import { listLogs } from "@/lib/logs"

// A fake GitHub: the sign-in code "good" is the account given; anything else fails.
function fakeGitHub(account = { id: 42, login: "alice" }) {
  const exchange = vi.fn(async (code: string) => {
    if (code !== "good") throw new GitHubError("bad_verification_code")
    return account
  })
  setTestGitHub({
    exchangeOAuthCode: exchange,
    getRepository: async () => null,
    hasRepositoryAccess: async () => false,
    resolveTag: async () => null,
    downloadTarball: async () => null,
    listCommitAuthors: async () => [],
  } satisfies GitHubClient)
  return exchange
}

function callback(opts: { email?: string | null; code?: string; query?: string | null; cookie?: string | null; error?: string; impersonator?: boolean } = {}) {
  const query = opts.query === undefined ? "s1" : opts.query
  const cookie = opts.cookie === undefined ? "s1" : opts.cookie
  const params = new URLSearchParams()
  if (opts.error) params.set("error", opts.error)
  else params.set("code", opts.code ?? "good")
  if (query !== null) params.set("state", query)
  const req = new NextRequest(`http://localhost/api/github/callback?${params}`)
  if (cookie !== null) req.cookies.set(GITHUB_OAUTH_STATE_COOKIE, cookie)
  const email = opts.email === undefined ? "s@kmitl.ac.th" : opts.email
  if (email) req.cookies.set("session", sessionFor(email))
  if (opts.impersonator) req.cookies.set("impersonator", createSessionToken({ email: "admin@kmitl.ac.th", name: "Admin" }))
  return GET(req)
}

const outcome = (res: Response) => {
  const url = new URL(res.headers.get("location")!)
  return url.pathname === "/profile" ? url.searchParams.get("github") : url.pathname + url.search
}

describe("GitHub Link sign-in (#209)", () => {
  let db: Queryable
  let student: number

  beforeEach(async () => {
    db = freshDb()
    setTestDb(db)
    student = (await createUser(db, { email: "s@kmitl.ac.th", name: "S" })).id
    vi.stubEnv("GITHUB_CLIENT_ID", "Iv1.client")
    vi.stubEnv("GITHUB_CLIENT_SECRET", "secret")
    vi.stubEnv("NEXTAUTH_URL", "http://localhost:3000")
  })

  afterEach(() => {
    setTestDb(null)
    setTestGitHub(null)
    vi.unstubAllEnvs()
  })

  describe("GET /api/github/link — start", () => {
    const start = (email: string | null = "s@kmitl.ac.th") => {
      const req = new NextRequest("http://localhost/api/github/link")
      if (email) req.cookies.set("session", sessionFor(email))
      return START(req)
    }

    it("sends a signed-in user to GitHub with a state pinned in a cookie", async () => {
      const res = await start()
      const to = new URL(res.headers.get("location")!)
      expect(to.origin + to.pathname).toBe("https://github.com/login/oauth/authorize")
      expect(to.searchParams.get("client_id")).toBe("Iv1.client")
      expect(to.searchParams.get("redirect_uri")).toBe("http://localhost:3000/api/github/callback")
      const cookie = res.cookies.get(GITHUB_OAUTH_STATE_COOKIE)!
      expect(cookie.value).toBe(to.searchParams.get("state"))
      expect(cookie.value.length).toBeGreaterThan(20)
      expect(cookie.path).toBe("/api/github/callback")
      expect(cookie.httpOnly).toBe(true)
    })

    it("needs a session", async () => {
      const res = await start(null)
      expect(new URL(res.headers.get("location")!).pathname).toBe("/login")
    })

    it("says so on the profile when GitHub is not configured", async () => {
      vi.stubEnv("GITHUB_CLIENT_SECRET", "")
      expect(outcome(await start())).toBe("unavailable")
    })
  })

  describe("GET /api/github/callback", () => {
    it("links the signed-in Student to the account that signed in, keeping no token", async () => {
      const exchange = fakeGitHub()
      const res = await callback()
      expect(outcome(res)).toBe("linked")
      expect(exchange).toHaveBeenCalledWith("good", "http://localhost:3000/api/github/callback")
      expect(await getGitHubLink(db, student)).toMatchObject({ githubId: 42, login: "alice" })
      const logs = await listLogs(db, { page: 1, pageSize: 10 })
      expect(logs.logs[0]).toMatchObject({ action: "github.link", actorId: student, targetId: student, detail: "@alice (42)" })
    })

    it("refuses an account linked to another Student", async () => {
      const other = (await createUser(db, { email: "o@kmitl.ac.th", name: "O" })).id
      await linkGitHubAccount(db, other, { id: 42, login: "alice" })
      fakeGitHub()
      expect(outcome(await callback())).toBe("taken")
      expect(await getGitHubLink(db, student)).toBeNull()
    })

    it("refuses a second account once linked", async () => {
      await linkGitHubAccount(db, student, { id: 7, login: "old" })
      fakeGitHub()
      expect(outcome(await callback())).toBe("already-linked")
      expect((await getGitHubLink(db, student))!.login).toBe("old")
    })

    it("reports a cancelled sign-in and a failed exchange without linking", async () => {
      fakeGitHub()
      expect(outcome(await callback({ error: "access_denied" }))).toBe("cancelled")
      expect(outcome(await callback({ code: "bad" }))).toBe("error")
      expect(await getGitHubLink(db, student)).toBeNull()
    })

    it("never links while an Admin is impersonating", async () => {
      const exchange = fakeGitHub()
      expect(outcome(await callback({ impersonator: true }))).toBe("impersonating")
      expect(exchange).not.toHaveBeenCalled()
      expect(await getGitHubLink(db, student)).toBeNull()
    })

    it("sends a callback without a session to sign in again", async () => {
      fakeGitHub()
      expect(outcome(await callback({ email: null }))).toBe("/login?error=session_ended")
    })

    describe("state check — CSRF", () => {
      it.each([
        ["no state in the query", { query: null }],
        ["no state cookie", { cookie: null }],
        ["a mismatching state", { query: "attacker" }],
      ])("rejects %s before asking GitHub", async (_, opts) => {
        const exchange = fakeGitHub()
        expect(outcome(await callback(opts))).toBe("invalid-state")
        expect(exchange).not.toHaveBeenCalled()
        expect(await getGitHubLink(db, student)).toBeNull()
      })

      it("clears the single-use state cookie on every way out", async () => {
        fakeGitHub()
        for (const res of [await callback(), await callback({ query: "x" })]) {
          const c = res.cookies.get(GITHUB_OAUTH_STATE_COOKIE)!
          expect(c.value).toBe("")
          expect(c.maxAge).toBe(0)
          expect(c.path).toBe("/api/github/callback")
        }
      })
    })
  })
})
