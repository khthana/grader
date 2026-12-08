import { NextResponse, type NextRequest } from "next/server"
import { getUserFromRequest } from "@/lib/auth-guard"
import { SESSION_ENDED_PATH } from "@/lib/auth"
import { githubCallbackUrl, githubOAuthConfig } from "@/lib/github/client"
import {
  createOAuthState,
  GITHUB_OAUTH_STATE_COOKIE,
  GITHUB_OAUTH_STATE_COOKIE_OPTIONS,
} from "@/lib/oauth-state"

// Start linking a GitHub account (#209, ADR 0018): send the signed-in user to
// sign in with GitHub through the course's GitHub App.
export async function GET(req: NextRequest) {
  const baseUrl = process.env.NEXTAUTH_URL ?? "http://localhost:3000"
  const user = await getUserFromRequest(req)
  if (!user) return NextResponse.redirect(new URL(SESSION_ENDED_PATH, baseUrl))

  const config = githubOAuthConfig()
  if (!config) return NextResponse.redirect(new URL("/profile?github=unavailable", baseUrl))

  // Bind this flow to this browser: the callback rejects any other state.
  const state = createOAuthState()
  const params = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: githubCallbackUrl(),
    state,
  })
  const response = NextResponse.redirect(`https://github.com/login/oauth/authorize?${params}`)
  response.cookies.set(GITHUB_OAUTH_STATE_COOKIE, state, GITHUB_OAUTH_STATE_COOKIE_OPTIONS)
  return response
}
