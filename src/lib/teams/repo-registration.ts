// Team repository registration checks (#212) — the one place they are written.
// A Team's repository must (1) be in the Course's organization, (2) be readable
// by the platform's App, and (3) be reachable by every member's GitHub Link.
// Each check is reported on its own, so a Student sees what to fix.
import type { GitHubClient, GitHubRepository } from "@/lib/github/client"
import { fullName } from "@/lib/users/name"

export interface RepoRef {
  owner: string
  name: string
}

export type CheckKey = "org" | "readable" | "access"
export interface RepoCheck {
  key: CheckKey
  status: "pass" | "fail" | "skipped"
  message: string
}

export interface RegistrationMember {
  title: string | null
  name: string
  githubLogin: string | null
}

export interface RegistrationResult {
  checks: RepoCheck[]
  /** The repository as GitHub names it — set only when every check passed. */
  repository: GitHubRepository | null
}

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/
const NAME = /^[A-Za-z0-9._-]{1,100}$/

/**
 * `owner/name`, or a github.com URL of it (with or without `.git` or a trailing
 * `/`). Null when it is neither.
 */
export function parseRepoInput(input: string): RepoRef | null {
  let text = input.trim()
  text = text.replace(/^(?:https?:\/\/)?(?:www\.)?github\.com\//i, "")
  text = text.replace(/\/+$/, "").replace(/\.git$/i, "")
  const parts = text.split("/")
  if (parts.length !== 2) return null
  const [owner, name] = parts
  if (!OWNER.test(owner) || !NAME.test(name) || name === "." || name === "..") return null
  return { owner, name }
}

const SKIPPED = "ยังไม่ได้ตรวจ — แก้ข้อก่อนหน้าก่อน"

/** Runs the three checks in order; a check after a failed one is skipped. */
export async function checkRepository(
  github: Pick<GitHubClient, "getRepository" | "hasRepositoryAccess">,
  org: string,
  ref: RepoRef,
  members: readonly RegistrationMember[]
): Promise<RegistrationResult> {
  const checks: RepoCheck[] = []
  const skipRest = (from: CheckKey[]) => {
    for (const key of from) checks.push({ key, status: "skipped", message: SKIPPED })
    return { checks, repository: null }
  }

  if (ref.owner.toLowerCase() !== org.toLowerCase()) {
    checks.push({
      key: "org",
      status: "fail",
      message: `repository ต้องอยู่ใน organization ${org} — สร้าง repository ใน organization ไม่ใช่ในบัญชีส่วนตัว`,
    })
    return skipRest(["readable", "access"])
  }
  checks.push({ key: "org", status: "pass", message: `อยู่ใน organization ${org}` })

  const repository = await github.getRepository(ref.owner, ref.name)
  if (repository && repository.owner.toLowerCase() !== org.toLowerCase()) {
    // GitHub followed a rename or transfer to a repository outside the organization.
    checks[0] = {
      key: "org",
      status: "fail",
      message: `${ref.owner}/${ref.name} ย้ายไปอยู่ที่ ${repository.owner}/${repository.name} ซึ่งไม่อยู่ใน organization ${org}`,
    }
    return skipRest(["readable", "access"])
  }
  if (!repository) {
    checks.push({
      key: "readable",
      status: "fail",
      message: `ไม่พบ ${ref.owner}/${ref.name} หรือระบบอ่านไม่ได้ — ตรวจชื่อ repository ให้ถูกต้อง`,
    })
    return skipRest(["access"])
  }
  checks.push({ key: "readable", status: "pass", message: "ระบบอ่าน repository ได้" })

  const unlinked = members.filter((m) => !m.githubLogin)
  const linked = members.filter((m): m is RegistrationMember & { githubLogin: string } => !!m.githubLogin)
  const noAccess: RegistrationMember[] = []
  for (const m of linked) {
    if (!(await github.hasRepositoryAccess(repository.owner, repository.name, m.githubLogin))) noAccess.push(m)
  }
  const problems: string[] = []
  if (unlinked.length > 0) {
    problems.push(`ยังไม่ผูกบัญชี GitHub: ${unlinked.map((m) => fullName(m)).join(", ")} — ผูกที่หน้าโปรไฟล์`)
  }
  if (noAccess.length > 0) {
    problems.push(
      `ยังเข้าถึง repository ไม่ได้: ${noAccess.map((m) => `${fullName(m)} (@${m.githubLogin})`).join(", ")} — เพิ่มเป็น collaborator ของ repository`
    )
  }
  if (problems.length > 0) {
    checks.push({ key: "access", status: "fail", message: problems.join(" · ") })
    return { checks, repository: null }
  }
  checks.push({ key: "access", status: "pass", message: "สมาชิกทุกคนเข้าถึง repository ได้" })
  return { checks, repository }
}
