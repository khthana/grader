import { redirect } from "next/navigation"
import { SESSION_ENDED_PATH } from "@/lib/auth"
import { getCurrentUser, isImpersonating } from "@/lib/session"
import { getDb } from "@/lib/db"
import { findUserByEmail, getStoredAiKey, getUserById } from "@/lib/users/repository"
import { fullName } from "@/lib/users/name"
import { ProfileForm } from "@/components/profile/ProfileForm"
import { AiKeyForm } from "@/components/profile/AiKeyForm"
import { aiKeyConfig, aiKeyStatus, canHavePersonalAiKey } from "@/lib/llm/ai-key"

export default async function ProfilePage() {
  const user = await getCurrentUser()
  if (!user) redirect(SESSION_ENDED_PATH)

  const db = getDb()
  const [record, detail] = await Promise.all([findUserByEmail(db, user.email), getUserById(db, user.id)])
  const hasPassword = record?.passwordHash != null
  // Personal AI Key (#173): Admin / Instructor only; the status, never the key.
  const aiKey = canHavePersonalAiKey(user.roles)
    ? aiKeyStatus(await getStoredAiKey(db, user.id), aiKeyConfig().secret)
    : null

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
          <AiKeyForm initial={aiKey} locked={await isImpersonating()} />
        </div>
      )}
    </div>
  )
}
