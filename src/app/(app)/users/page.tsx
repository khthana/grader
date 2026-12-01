import { PageTitle } from "@/components/shell/ComingSoon"
import { UsersTable } from "@/components/users/UsersTable"
import { getCurrentUser } from "@/lib/session"
import { isImpersonationEnabled } from "@/lib/users/impersonation"

export default async function UsersPage() {
  const user = await getCurrentUser()
  // On in development; in production only with ALLOW_IMPERSONATION=true.
  const allowImpersonation = isImpersonationEnabled()

  return (
    <div className="flex flex-col gap-6">
      <PageTitle icon="users">จัดการผู้ใช้</PageTitle>
      <UsersTable currentUserId={user?.id} allowImpersonation={allowImpersonation} />
    </div>
  )
}
