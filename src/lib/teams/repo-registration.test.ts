import { describe, it, expect } from "vitest"
import { checkRepository, parseRepoInput } from "./repo-registration"
import type { GitHubRepository } from "@/lib/github/client"

describe("parseRepoInput (#212)", () => {
  it.each([
    ["Cyber-OOP-69/team-7", { owner: "Cyber-OOP-69", name: "team-7" }],
    ["  Cyber-OOP-69/team-7  ", { owner: "Cyber-OOP-69", name: "team-7" }],
    ["https://github.com/Cyber-OOP-69/team-7", { owner: "Cyber-OOP-69", name: "team-7" }],
    ["https://github.com/Cyber-OOP-69/team-7.git", { owner: "Cyber-OOP-69", name: "team-7" }],
    ["github.com/Cyber-OOP-69/secure.gate_2/", { owner: "Cyber-OOP-69", name: "secure.gate_2" }],
  ])("reads %j", (input, ref) => {
    expect(parseRepoInput(input)).toEqual(ref)
  })

  it.each(["", "team-7", "a/b/c", "Cyber-OOP-69/", "/team-7", "bad owner/x", "org/..", "https://gitlab.com/a/b"])(
    "rejects %j",
    (input) => {
      expect(parseRepoInput(input)).toBeNull()
    }
  )
})

describe("checkRepository (#212)", () => {
  const ORG = "Cyber-OOP-69"
  const repo: GitHubRepository = { id: 77, owner: "Cyber-OOP-69", name: "team-7" }
  const fake = (opts: { exists?: boolean; access?: string[] } = {}) => ({
    getRepository: async () => (opts.exists === false ? null : repo),
    hasRepositoryAccess: async (_o: string, _n: string, login: string) => (opts.access ?? []).includes(login),
    resolveTag: async () => null,
    downloadTarball: async () => null,
  })
  const alice = { title: "นางสาว", name: "อลิซ", githubLogin: "alice" }
  const bob = { title: null, name: "Bob", githubLogin: "bob" }
  const carl = { title: null, name: "Carl", githubLogin: null }
  const statuses = (r: { checks: { status: string }[] }) => r.checks.map((c) => c.status)

  it("passes all three and returns GitHub's name of the repository", async () => {
    const r = await checkRepository(fake({ access: ["alice", "bob"] }), ORG, { owner: "cyber-oop-69", name: "TEAM-7" }, [alice, bob])
    expect(statuses(r)).toEqual(["pass", "pass", "pass"])
    expect(r.repository).toEqual(repo)
  })

  it("fails a repository outside the organization and skips the rest", async () => {
    const r = await checkRepository(fake(), ORG, { owner: "alice", name: "team-7" }, [alice])
    expect(statuses(r)).toEqual(["fail", "skipped", "skipped"])
    expect(r.checks[0].message).toContain("Cyber-OOP-69")
    expect(r.repository).toBeNull()
  })

  it("fails a repository the App cannot read", async () => {
    const r = await checkRepository(fake({ exists: false }), ORG, { owner: ORG, name: "nope" }, [alice])
    expect(statuses(r)).toEqual(["pass", "fail", "skipped"])
    expect(r.repository).toBeNull()
  })

  it("names a member with no GitHub Link and a member without access", async () => {
    const r = await checkRepository(fake({ access: ["alice"] }), ORG, { owner: ORG, name: "team-7" }, [alice, bob, carl])
    expect(statuses(r)).toEqual(["pass", "pass", "fail"])
    expect(r.checks[2].message).toContain("ยังไม่ผูกบัญชี GitHub: Carl")
    expect(r.checks[2].message).toContain("ยังเข้าถึง repository ไม่ได้: Bob (@bob)")
    expect(r.checks[2].message).not.toContain("อลิซ")
    expect(r.repository).toBeNull()
  })
})
