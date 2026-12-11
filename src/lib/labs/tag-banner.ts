// The tag banner of a GitHub Milestone (#217, SPEC_GitHub_Grader decision 12):
// the platform never sends on its own, so when a Student opens the Milestone
// page their Team's tag is looked up once and compared with the commit that
// counts now. The one rule for which banner shows. Pure, client-safe.

export interface TagBanner {
  /** not-sent: the tag exists, nothing sent yet; moved: the tag points past the counted commit. */
  kind: "not-sent" | "moved"
  tag: string
}

/** The banner for a tag at `tagSha` (null: no tag) against the Counted Lab Submission's commit (null: none). */
export function tagBanner(tag: string, tagSha: string | null, countedSha: string | null): TagBanner | null {
  if (tagSha === null) return null
  if (countedSha === null) return { kind: "not-sent", tag }
  return tagSha === countedSha ? null : { kind: "moved", tag }
}

/** What the banner says (Thai). */
export const tagBannerText = (b: TagBanner) =>
  b.kind === "not-sent" ? `พบ tag ${b.tag} แต่ยังไม่ได้กดส่ง งานยังไม่ถูกนับ` : `tag ${b.tag} ชี้ไปที่ commit ที่ยังไม่ได้ส่ง`
