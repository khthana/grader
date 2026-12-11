import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { NextRequest } from "next/server"
import { POST as register } from "./mine/repository/route"
import { PUT as change } from "./[teamId]/repository/route"
import { courseFixture, setTestDb, sessionFor, type CourseFixture } from "@/lib/test-support/db"
import { createUser, assignRole } from "@/lib/users/repository"
import { createEnrollment } from "@/lib/enrollments/repository"
import { updateCourse } from "@/lib/courses/repository"
import { linkGitHubAccount } from "@/lib/github/links"
import { setTestGitHub, GitHubError, type GitHubClient, type GitHubRepository } from "@/lib/github/client"
import { createTeams, getTeam, listTeams } from "@/lib/teams/repository"
import { listLogs } from "@/lib/logs"

const BASE = "http://localhost/api/courses/C01/2567/1/teams"
const slug = { params: Promise.resolve({ code: "C01", year: "2567", semester: "1" }) }
const teamParams = (teamId: number | string) => ({
  params: Promise.resolve({ code: "C01", year: "2567", semester: "1", teamId: String(teamId) }),
})

function req(method: string, url: string, email: string, body?: unknown) {
  const r = new NextRequest(url, { method, body: body === undefined ? undefined : JSON.stringify(body) })
  r.cookies.set("session", sessionFor(email))
  return r
}

describe("Team repository registration (#212)", () => {
  let f: CourseFixture
  const ids: Record<string, number> = {}
  let teamId: number
  let otherTeamId: number
  // GitHub as the fake sees it: repositories by "owner/name" (lower case) and who can reach each.
  const repos = new Map<string, { repo: GitHubRepository; access: string[] }>()

  async function student(sid: string, login: string | null) {
    const u = await createUser(f.db, { email: `${sid}@kmitl.ac.th`, name: `S${sid}`, idCode: sid })
    await assignRole(f.db, u.id, "Student")
    await createEnrollment(f.db, { courseCode: "C01", courseYear: 2567, courseSemester: 1, userId: u.id, studyGroup: "1" })
    if (login) await linkGitHubAccount(f.db, u.id, { id: u.id + 1000, login })
    ids[sid] = u.id
  }
  const emailOf = (sid: string) => `${sid}@kmitl.ac.th`
  const registerAs = (sid: string, repository: unknown) =>
    register(req("POST", `${BASE}/mine/repository`, emailOf(sid), { repository }), slug)
  const changeAs = (email: string, id: number, repository: unknown) =>
    change(req("PUT", `${BASE}/${id}/repository`, email, { repository }), teamParams(id))

  beforeEach(async () => {
    f = await courseFixture()
    setTestDb(f.db)
    vi.stubEnv("GITHUB_ORG", "Cyber-OOP-69")
    await updateCourse(f.db, f.course, { nameTh: f.course.nameTh, nameEn: f.course.nameEn, language: "cpp" })
    await student("66010001", "alice")
    await student("66010002", "bob")
    await student("66010003", null)
    await student("66010004", "dave")
    ;[teamId, otherTeamId] = await createTeams(f.db, f.course, [
      [ids["66010001"], ids["66010002"]],
      [ids["66010004"]],
    ]).then(async () => (await listTeams(f.db, f.course)).map((t) => t.id))
    repos.clear()
    repos.set("cyber-oop-69/team-1", { repo: { id: 501, owner: "Cyber-OOP-69", name: "team-1" }, access: ["alice", "bob"] })
    repos.set("cyber-oop-69/team-2", { repo: { id: 502, owner: "Cyber-OOP-69", name: "team-2" }, access: ["alice", "dave"] })
    setTestGitHub({
      exchangeOAuthCode: async () => ({ id: 0, login: "x" }),
      getRepository: async (owner, name) => repos.get(`${owner}/${name}`.toLowerCase())?.repo ?? null,
      hasRepositoryAccess: async (owner, name, login) =>
        repos.get(`${owner}/${name}`.toLowerCase())?.access.includes(login) ?? false,
      resolveTag: async () => null,
      downloadTarball: async () => null,
      listCommitAuthors: async () => [],
    } satisfies GitHubClient)
  })

  afterEach(() => {
    setTestDb(null)
    setTestGitHub(null)
    vi.unstubAllEnvs()
  })

  it("a member registers once when all three checks pass; GitHub's name is kept; logged", async () => {
    const res = await registerAs("66010002", "https://github.com/cyber-oop-69/TEAM-1.git")
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.checks.map((c: { status: string }) => c.status)).toEqual(["pass", "pass", "pass"])
    expect(body.repository).toEqual({ owner: "Cyber-OOP-69", name: "team-1" })
    expect((await getTeam(f.db, f.course, teamId))?.repository).toEqual({ owner: "Cyber-OOP-69", name: "team-1" })

    const again = await registerAs("66010001", "Cyber-OOP-69/team-2")
    expect(again.status).toBe(409)
    expect((await getTeam(f.db, f.course, teamId))?.repository?.name).toBe("team-1")

    const { logs } = await listLogs(f.db, { action: "team.repository", page: 1, pageSize: 10 })
    expect(logs.map((l) => l.detail)).toEqual(["ทีม 1: ไม่มี → Cyber-OOP-69/team-1"])
  })

  it("a failing registration is not saved, and each check comes back", async () => {
    const outside = await registerAs("66010001", "alice/team-1")
    expect(outside.status).toBe(422)
    expect((await outside.json()).checks.map((c: { status: string }) => c.status)).toEqual(["fail", "skipped", "skipped"])

    const missing = await registerAs("66010001", "Cyber-OOP-69/nope")
    expect((await missing.json()).checks.map((c: { status: string }) => c.status)).toEqual(["pass", "fail", "skipped"])

    repos.get("cyber-oop-69/team-1")!.access = ["alice"]
    const noAccess = await registerAs("66010001", "Cyber-OOP-69/team-1")
    const checks = (await noAccess.json()).checks
    expect(checks[2]).toMatchObject({ key: "access", status: "fail" })
    expect(checks[2].message).toContain("S66010002 (@bob)")

    expect(await registerAs("66010001", "not a repo")).toHaveProperty("status", 400)
    expect((await getTeam(f.db, f.course, teamId))?.repository).toBeNull()
  })

  it("names a member without a GitHub Link", async () => {
    await createTeams(f.db, f.course, [[ids["66010003"]]])
    const res = await registerAs("66010003", "Cyber-OOP-69/team-1")
    expect(res.status).toBe(422)
    expect((await res.json()).checks[2].message).toContain("ยังไม่ผูกบัญชี GitHub: S66010003")
  })

  it("one repository belongs to one Team", async () => {
    repos.get("cyber-oop-69/team-2")!.access = ["alice", "bob", "dave"]
    expect((await registerAs("66010001", "Cyber-OOP-69/team-2")).status).toBe(200)
    const taken = await registerAs("66010004", "Cyber-OOP-69/team-2")
    expect(taken.status).toBe(409)
    expect((await taken.json()).error).toContain("ทีมอื่น")
    expect((await getTeam(f.db, f.course, otherTeamId))?.repository).toBeNull()
  })

  it("a member's registration never replaces one a teammate saved meanwhile", async () => {
    repos.get("cyber-oop-69/team-2")!.access = ["alice", "bob"]
    // Bob's request read the Team before Alice's save landed.
    const stale = (await getTeam(f.db, f.course, teamId))!
    expect((await registerAs("66010001", "Cyber-OOP-69/team-1")).status).toBe(200)
    const { registerRepository } = await import("@/lib/teams/register-repository")
    const res = await registerRepository(f.db, stale, "Cyber-OOP-69/team-2", { id: ids["66010002"], email: emailOf("66010002") }, { replace: false })
    expect(res.status).toBe(409)
    expect((await res.json()).error).toContain("ทีมนี้ลงทะเบียน repository แล้ว")
    expect((await getTeam(f.db, f.course, teamId))?.repository?.name).toBe("team-1")
  })

  it("a repository GitHub moved out of the organization fails the first check", async () => {
    repos.set("cyber-oop-69/old", { repo: { id: 900, owner: "someone", name: "moved" }, access: ["alice", "bob"] })
    const res = await registerAs("66010001", "Cyber-OOP-69/old")
    expect(res.status).toBe(422)
    expect((await res.json()).checks.map((c: { status: string }) => c.status)).toEqual(["fail", "skipped", "skipped"])
  })

  it("a Student with no Team, and a GitHub failure, are reported", async () => {
    const loner = await createUser(f.db, { email: "lone@kmitl.ac.th", name: "Lone", idCode: "66010009" })
    await assignRole(f.db, loner.id, "Student")
    await createEnrollment(f.db, { courseCode: "C01", courseYear: 2567, courseSemester: 1, userId: loner.id, studyGroup: "1" })
    const none = await register(req("POST", `${BASE}/mine/repository`, "lone@kmitl.ac.th", { repository: "Cyber-OOP-69/team-1" }), slug)
    expect(none.status).toBe(404)

    setTestGitHub({
      exchangeOAuthCode: async () => ({ id: 0, login: "x" }),
      getRepository: async () => {
        throw new GitHubError("HTTP 500")
      },
      hasRepositoryAccess: async () => false,
      resolveTag: async () => null,
      downloadTarball: async () => null,
      listCommitAuthors: async () => [],
    })
    const down = await registerAs("66010001", "Cyber-OOP-69/team-1")
    expect(down.status).toBe(502)
    expect((await down.json()).error).not.toContain("HTTP")
  })

  it("staff change or clear a Team's repository, logged; a TA or Student cannot", async () => {
    await registerAs("66010001", "Cyber-OOP-69/team-1")
    repos.get("cyber-oop-69/team-2")!.access = ["alice", "bob"]
    const res = await changeAs(f.ins.email, teamId, "Cyber-OOP-69/team-2")
    expect(res.status).toBe(200)
    expect((await getTeam(f.db, f.course, teamId))?.repository?.name).toBe("team-2")

    expect((await changeAs(f.ta.email, teamId, null)).status).toBe(403)
    expect((await changeAs(emailOf("66010001"), teamId, null)).status).toBe(403)

    expect((await changeAs(f.ins.email, teamId, null)).status).toBe(200)
    expect((await getTeam(f.db, f.course, teamId))?.repository).toBeNull()
    expect((await changeAs(f.ins.email, 99999, null)).status).toBe(404)

    const { logs } = await listLogs(f.db, { action: "team.repository", page: 1, pageSize: 10 })
    expect(logs.map((l) => l.detail).sort()).toEqual([
      "ทีม 1: Cyber-OOP-69/team-1 → Cyber-OOP-69/team-2",
      "ทีม 1: Cyber-OOP-69/team-2 → ไม่มี",
      "ทีม 1: ไม่มี → Cyber-OOP-69/team-1",
    ])
  })
})
