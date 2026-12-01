import { fullName, resolveNameFields } from "@/lib/users/name"

export interface StoredName {
  titleTh: string | null
  firstNameTh: string | null
  lastNameTh: string | null
  name: string
}

export interface GivenName {
  titleTh?: string | null
  firstNameTh: string
  lastNameTh: string
}

/** Both names as Full Names, for the staff to compare. */
export interface NameMismatch {
  stored: string
  given: string
}

function squash(text: string): string {
  return text.trim().replace(/\s+/g, " ")
}

/**
 * Name Mismatch (CONTEXT.md): a Roster row naming a Student ID that already
 * belongs to a User, with a different first or last name — compared after
 * trimming and collapsing spaces, the Title not compared. Reported, never
 * written over the stored name. null = the names agree.
 */
export function nameMismatch(stored: StoredName, given: GivenName): NameMismatch | null {
  const { firstNameTh, lastNameTh } = resolveNameFields(stored)
  if (
    squash(firstNameTh) === squash(given.firstNameTh) &&
    squash(lastNameTh) === squash(given.lastNameTh)
  ) {
    return null
  }
  return {
    stored: fullName({ title: stored.titleTh, name: squash(stored.name) }),
    given: fullName({
      title: given.titleTh,
      name: squash(`${given.firstNameTh} ${given.lastNameTh}`),
    }),
  }
}
