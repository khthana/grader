import { redirect } from "next/navigation"
import { SESSION_ENDED_PATH } from "@/lib/auth"
import { getCurrentUser, isImpersonating } from "@/lib/session"
import { getDb } from "@/lib/db"
import { findUserByEmail, getStoredAiKey, getUserById } from "@/lib/users/repository"
import { fullName } from "@/lib/users/name"
import { ProfileForm } from "@/components/profile/ProfileForm"
import { AiKeyForm } from "@/components/profile/AiKeyForm"
import { aiKeyConfig, aiKeyStatus, canHavePersonalAiKey } from "@/lib/llm/ai-key"
import { GitHubLinkCard } from "@/components/profile/GitHubLinkCard"
import { canLinkGitHub, getGitHubLink } from "@/lib/github/links"
import { githubOAuthConfig } from "@/lib/github/client"
import { githubLinkMessage } from "@/lib/github/link-outcome"

export default async function ProfilePage({ searchParams }: { searchParams: Promise<{ github?: string }> }) {
  const user = await getCurrentUser()
  if (!user) redirect(SESSION_ENDED_PATH)

  const db = getDb()
  const [record, detail] = await Promise.all([findUserByEmail(db, user.email), getUserById(db, user.id)])
  const hasPassword = record?.passwordHash != null
  // Personal AI Key (#173): Admin / Instructor only; the status, never the key.
  const aiKey = canHavePersonalAiKey(user.roles)
    ? aiKeyStatus(await getStoredAiKey(db, user.id), aiKeyConfig().secret)
    : null
  // GitHub Link (#209): for Students (Project Milestones come from GitHub), or
  // anyone already linked. Hidden while the GitHub App isn't configured.
  const github = await getGitHubLink(db, user.id)
  const githubMessage = githubLinkMessage((await searchParams).github)
  const showGitHub = github !== null || githubMessage !== null || (canLinkGitHub(user.roles) && githubOAuthConfig() !== null)
  const impersonating = await isImpersonating()

  return (
    <div className="mx-auto max-w-2xl px-4 py-8">
      <h1 className="mb-6 font-thai text-2xl font-semibold text-slate-800">โปรไฟล์</h1>
      <ProfileForm
        email={user.email}
        name={fullName({ title: detail?.titleTh, name: user.name })}
        nickname={user.nickname}
        picture={user.picture}
        activeRole={user.roles[0] ?? ""}
        hasPassword={hasPassword}
      />
      {aiKey && (
        <div className="mt-6">
          <AiKeyForm initial={aiKey} locked={impersonating} />
        </div>
      )}
      {showGitHub && (
        <div className="mt-6">
          <GitHubLinkCard
            link={github && { login: github.login, linkedAt: github.linkedAt.toISOString() }}
            message={githubMessage}
            locked={impersonating}
          />
        </div>
      )}
    </div>
  )
}
