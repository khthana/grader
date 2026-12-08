import { NextResponse, type NextRequest } from "next/server"
import { getUserFromRequest, isImpersonatingRequest } from "@/lib/auth-guard"
import { SESSION_ENDED_PATH } from "@/lib/auth"
import { getDb } from "@/lib/db"
import { getGitHub, githubCallbackUrl, GitHubError } from "@/lib/github/client"
import { linkGitHubAccount } from "@/lib/github/links"
import { safeLog } from "@/lib/logs"
import {
  GITHUB_OAUTH_STATE_COOKIE,
  GITHUB_OAUTH_STATE_COOKIE_OPTIONS,
  oauthStateMatches,
} from "@/lib/oauth-state"

import type { GitHubLinkOutcome } from "@/lib/github/link-outcome"

export async function GET(req: NextRequest) {
  // The state cookie is single-use: clear it on every way out.
  const response = await handleCallback(req)
  response.cookies.set(GITHUB_OAUTH_STATE_COOKIE, "", { ...GITHUB_OAUTH_STATE_COOKIE_OPTIONS, maxAge: 0 })
  return response
}

async function handleCallback(req: NextRequest): Promise<NextResponse> {
  const baseUrl = process.env.NEXTAUTH_URL ?? "http://localhost:3000"
  const back = (outcome: GitHubLinkOutcome) =>
    NextResponse.redirect(new URL(`/profile?github=${outcome}`, baseUrl))
  const { searchParams } = new URL(req.url)

  // CSRF: only finish a flow this browser started — checked before anything
  // else, so a forged callback never reaches GitHub or the DB.
  if (!oauthStateMatches(req.cookies.get(GITHUB_OAUTH_STATE_COOKIE)?.value, searchParams.get("state"))) {
    return back("invalid-state")
  }
  const user = await getUserFromRequest(req)
  if (!user) return NextResponse.redirect(new URL(SESSION_ENDED_PATH, baseUrl))
  // An Admin viewing as a Student must not prove a GitHub account for them.
  if (isImpersonatingRequest(req)) return back("impersonating")

  const code = searchParams.get("code")
  if (searchParams.get("error") || !code) return back("cancelled")

  let account
  try {
    // The token GitHub hands out is used inside this call only and never kept.
    account = await getGitHub().exchangeOAuthCode(code, githubCallbackUrl())
  } catch (err) {
    if (!(err instanceof GitHubError)) console.error("GitHub sign-in failed", err)
    return back("error")
  }

  const db = getDb()
  const result = await linkGitHubAccount(db, user.id, account)
  if (!result.ok) return back(result.reason)
  await safeLog(db, {
    actorId: user.id,
    actorEmail: user.email,
    action: "github.link",
    targetId: user.id,
    targetEmail: user.email,
    detail: `@${account.login} (${account.id})`,
  })
  return back("linked")
}
