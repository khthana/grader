import { verifySessionToken } from "./auth"
import { getDb } from "./db"
import { findUserByEmail, getUserWithRoles, type UserWithRoles } from "./users/repository"

// The one place a session cookie becomes a user — shared by route handlers
// (getUserFromRequest) and server components (getCurrentUser). A signed token
// is not enough on its own: the account must still exist and be active, so an
// Admin deactivating a user ends their open 8h sessions immediately (#75).
export async function resolveSessionUser(
  token: string | undefined
): Promise<UserWithRoles | null> {
  const session = token ? verifySessionToken(token) : null
  return session ? resolveActiveUser(session.email) : null
}

// The account a signed token names, with roles — null unless it exists and is
// active. Also the Use Case Game token's gate (#12), which is never a session.
export async function resolveActiveUser(email: string): Promise<UserWithRoles | null> {
  const db = getDb()
  const user = await findUserByEmail(db, email)
  if (!user?.isActive) return null
  return getUserWithRoles(db, user.id)
}
