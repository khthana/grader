interface NameSource {
  firstNameTh?: string | null
  lastNameTh?: string | null
  name?: string | null
}

// Prefer the structured Thai name; otherwise derive it from the display name
// (first token → first name, the rest → last name) so the edit form is never
// blank for legacy/imported users that only have a display name.
export function resolveNameFields(d: NameSource): { firstNameTh: string; lastNameTh: string } {
  const first = (d.firstNameTh ?? "").trim()
  const last = (d.lastNameTh ?? "").trim()
  if (first || last) return { firstNameTh: first, lastNameTh: last }

  const parts = (d.name ?? "").trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return { firstNameTh: "", lastNameTh: "" }
  return { firstNameTh: parts[0], lastNameTh: parts.slice(1).join(" ") }
}

/**
 * Full Name (CONTEXT.md): the person's Title (คำนำหน้า) written straight onto
 * their name, no space — "นายสมชาย ใจดี". A blank Title is no Title. The one
 * rule for naming a person on screen; spreadsheet exports keep the Title in
 * its own column instead, and the navbar keeps Nickname-or-name.
 */
export function fullName(person: { title?: string | null; name: string }): string {
  return `${(person.title ?? "").trim()}${person.name}`
}
