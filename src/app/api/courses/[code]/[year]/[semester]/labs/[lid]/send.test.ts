import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { NextRequest, type NextResponse } from "next/server"
import { PUT as SET_WINDOWS } from "./windows/route"
import { POST as SEND } from "./send/route"
import { POST as SUBMIT } from "./submit/route"
import { GET as MINE } from "./submissions/route"
import { GET as ONE } from "./submissions/[sid]/route"
import { GET as REVIEW } from "./review/route"
import { POST as BULK } from "./manual-scores/bulk/route"
import { courseFixture, setTestDb, sessionFor, type CourseFixture } from "@/lib/test-support/db"
import { updateCourse } from "@/lib/courses/repository"
import { assignRole, createUser } from "@/lib/users/repository"
import { createEnrollment } from "@/lib/enrollments/repository"
import { listWeeks } from "@/lib/weeks/repository"
import { GitHubError, setTestGitHub, type GitHubClient } from "@/lib/github/client"
import { parseLabPack } from "@/lib/labs/pack"
import { createLab } from "@/lib/labs/repository"
import { processNextRun } from "@/lib/labs/queue"
import { getLabSubmission, listCountedSubmissions } from "@/lib/labs/submissions"
import { addTeamMember, createTeams, getTeamOf, removeTeamMember, setTeamRepository } from "@/lib/teams/repository"
import { enqueueRegrades } from "@/lib/labs/regrade"
import { fakeLabRunner, samplePackJson, zipPack } from "@/lib/test-support/lab"
import { makeTarball } from "@/lib/test-support/tar"
import { linkGitHubAccount } from "@/lib/github/links"
import { resolveStudentLab, studentTagBanner } from "@/lib/labs/student-access"
import { listMilestoneSends } from "@/lib/labs/milestone-sends"

type Handler = (req: NextRequest, ctx: { params: Promise<never> }) => Promise<NextResponse>

const HOUR = 3_600_000
const ago = (ms: number) => new Date(Date.now() - ms).toISOString()
const later = (ms: number) => new Date(Date.now() + ms).toISOString()
const SHA1 = "1".repeat(40)
const SHA2 = "2".repeat(40)

/**
 * A GitHub pack (#215): tag m1, lab.cpp + README.md required; one repository-shaped
 * fixture. R5 is scored per Student (#216): 1 point for 2+ commits of their own.
 */
function githubPackZip() {
  const sample = samplePackJson()
  const rubric = (sample.rubric as { id: string }[]).map((r) =>
    r.id === "R5" ? { ...r, auto: { points: 1, all: ["commits.mine >= 2"] }, manual: { points: 1 } } : r
  )
  const json = { ...sample, rubric, source: "github", tag_name: "m1", required_files: ["lab.cpp", "README.md"], repo_max_mb: 1 }
  delete (json as Record<string, unknown>).files
  return zipPack({
    "pack.json": json,
    "overlay/check.cpp": "// the unit tests\n",
    "fixtures/team/lab.cpp": "int main() {}\n",
    "fixtures/team/README.md": "# team\n",
    "fixtures/expected.json": { team: { "steps.build.ok": true } },
  })
}

describe("Sending a Project Milestone from GitHub (#215)", () => {
  let f: CourseFixture
  let labId: number
  const ann = "ann@kmitl.ac.th" // Team 1, with a repository
  const ben = "ben@kmitl.ac.th" // Team 1
  const cat = "cat@kmitl.ac.th" // no Team
  const ids: Record<string, number> = {}
  /** The tag's commit now, per "owner/name"; a missing key = no tag. */
  let tags: Record<string, string>
  /** The tarball per commit. */
  let tarballs: Record<string, Uint8Array>
  let downloads: string[]
  let githubDown: boolean
  /** GitHub's account id per commit up to each sha (#216); null = tied to no account. */
  let authors: Record<string, (number | null)[]>

  const ctx = (extra: Record<string, string> = {}) => ({
    params: Promise.resolve({
      code: f.course.code,
      year: String(f.course.year),
      semester: String(f.course.semester),
      lid: String(labId),
      ...extra,
    }) as Promise<never>,
  })
  async function call(handler: Handler, email: string, opts: { method?: string; body?: unknown; params?: Record<string, string> } = {}) {
    const r = new NextRequest("http://localhost/api/x", {
      method: opts.method ?? "GET",
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    })
    r.cookies.set("session", sessionFor(email))
    const res = await handler(r, ctx(opts.params))
    return { status: res.status, body: await res.json() }
  }
  const send = (email: string) => call(SEND as Handler, email, { method: "POST" })
  const work = () => processNextRun(f.db, fakeLabRunner(), new Date())

  async function enrol(email: string) {
    const u = await createUser(f.db, { email, name: email })
    await assignRole(f.db, u.id, "Student")
    await createEnrollment(f.db, {
      courseCode: f.course.code,
      courseYear: f.course.year,
      courseSemester: f.course.semester,
      userId: u.id,
      studyGroup: "1",
    })
    ids[email] = u.id
  }

  beforeEach(async () => {
    f = await courseFixture()
    setTestDb(f.db)
    await updateCourse(f.db, f.course, { nameTh: f.course.nameTh, nameEn: f.course.nameEn, language: "cpp" })
    for (const e of [ann, ben, cat]) await enrol(e)
    await createTeams(f.db, f.course, [[ids[ann], ids[ben]]])
    const team = (await getTeamOf(f.db, f.course, ids[ann]))!
    await setTeamRepository(f.db, team.id, { id: 99, owner: "Cyber-OOP-69", name: "team-1" }, ids[ann], { replace: false })

    tags = { "Cyber-OOP-69/team-1": SHA1 }
    tarballs = {
      [SHA1]: makeTarball([
        { name: "lab.cpp", data: "int main() {}\n" },
        { name: ".grader/lab", data: "#!/bin/sh\necho fake" },
      ]),
      [SHA2]: makeTarball([{ name: "lab.cpp", data: "int main() { return 0; }\n" }, { name: "README.md", data: "# t" }]),
    }
    downloads = []
    githubDown = false
    authors = {}
    setTestGitHub({
      getRepository: async () => null,
      hasRepositoryAccess: async () => true,
      exchangeOAuthCode: async () => ({ id: 1, login: "x" }),
      resolveTag: async (owner, name, tag) => {
        if (githubDown) throw new GitHubError("down")
        return tag === "m1" ? (tags[`${owner}/${name}`] ?? null) : null
      },
      downloadTarball: async (_o, _n, sha) => {
        if (githubDown) throw new GitHubError("down")
        downloads.push(sha)
        return tarballs[sha] ?? null
      },
      listCommitAuthors: async (_o, _n, sha) => {
        if (githubDown) throw new GitHubError("down")
        return authors[sha] ?? []
      },
    } satisfies GitHubClient)

    const parsed = parseLabPack(githubPackZip())
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors))
    const [w1] = await listWeeks(f.db, f.course)
    labId = (await createLab(f.db, f.course, { weekId: w1.id, bundle: parsed, createdBy: f.ins.id })).labId
    expect((await work())?.outcome).toBe("done") // the Fixtures pass
    const open = { opensAt: ago(HOUR), dueAt: later(HOUR), closesAt: later(2 * HOUR) }
    expect((await call(SET_WINDOWS as Handler, f.ins.email, { method: "PUT", body: { windows: [{ groupKey: "1", ...open }] } })).status).toBe(200)
  })
  afterEach(() => {
    setTestDb(null)
    setTestGitHub(null)
  })

  it("ส่งงาน resolves the tag, records the commit, the sender and the Team's members, and queues a check", async () => {
    const res = await send(ben)
    expect(res.status).toBe(201)
    const sub = (await call(MINE as Handler, ann)).body.submissions[0]
    expect(sub).toMatchObject({ isLate: false, status: "queued", commit: { tag: "m1", sha: SHA1 } })
    const record = (await getLabSubmission(f.db, labId, sub.id))!
    expect(record.userId).toBe(ids[ben])
    expect(record.members).toEqual([ids[ann], ids[ben]].sort((a, b) => a - b))
  })

  it("the worker checks the commit: .grader/ dropped, missing required files listed, checking goes on", async () => {
    await send(ann)
    const runner = fakeLabRunner()
    await processNextRun(f.db, runner, new Date())
    expect(downloads).toEqual([SHA1])
    expect(Object.keys(runner.requests[0].files).sort()).toEqual(["check.cpp", "lab.cpp"])
    const sid = (await call(MINE as Handler, ann)).body.submissions[0].id
    const detail = await call(ONE as Handler, ben, { params: { sid: String(sid) } })
    expect(detail.status).toBe(200)
    expect(detail.body.submission.status).toBe("checked")
    expect(detail.body.submission.result.missingFiles).toEqual(["README.md"])
    expect(detail.body.submission.files).toEqual(["lab.cpp"])
    expect(detail.body.submission.commit).toEqual({ tag: "m1", sha: SHA1 })
  })

  it("the Team's latest send counts for every member; moving the tag never changes a sent one", async () => {
    await send(ann)
    tags["Cyber-OOP-69/team-1"] = SHA2
    await send(ben)
    const counted = await listCountedSubmissions(f.db, labId)
    expect(counted.get(ids[ann])!.id).toBe(counted.get(ids[ben])!.id)
    expect(counted.has(ids[cat])).toBe(false)
    const subs = (await call(MINE as Handler, ann)).body.submissions
    expect(subs.map((s: { commit: { sha: string } }) => s.commit.sha)).toEqual([SHA2, SHA1])
    // The earlier send was superseded while queued; the latest is checked at its own commit.
    await work()
    expect(downloads).toEqual([SHA2])
  })

  it("staff score a Team's send once, and it applies to every member", async () => {
    await send(ann)
    await work()
    const sid = (await call(MINE as Handler, ann)).body.submissions[0].id
    // Both members' rows carry the one submission; selecting both scores it once.
    const bulk = await call(BULK as Handler, f.ins.email, { method: "POST", body: { submissionIds: [sid, sid] } })
    expect(bulk.status).toBe(200)
    const rows = (await call(REVIEW as Handler, f.ins.email)).body.rows as { userId: number; submissionId: number; manualTotal: number }[]
    const of = (email: string) => rows.find((r) => r.userId === ids[email])!
    expect(of(ann)).toMatchObject({ submissionId: sid, manualTotal: 2 })
    expect(of(ben)).toMatchObject({ submissionId: sid, manualTotal: 2 })
    expect(of(cat).submissionId).toBeNull()
  })

  it("a regrade after the tag moved checks the commit that was sent", async () => {
    await send(ann)
    await work()
    tags["Cyber-OOP-69/team-1"] = SHA2
    const lab = await f.db.query<{ current_version_id: number }>(`SELECT current_version_id FROM labs WHERE id = $1`, [labId])
    expect(await enqueueRegrades(f.db, labId, lab.rows[0].current_version_id, new Date())).toBe(1)
    expect((await work())?.kind).toBe("regrade")
    expect(downloads).toEqual([SHA1, SHA1])
  })

  it("a Student who moved Teams never cancels their old Team's waiting send", async () => {
    await send(ann) // Team 1, queued
    await removeTeamMember(f.db, f.course, ids[ann])
    await createTeams(f.db, f.course, [[ids[cat]]])
    const team2 = (await getTeamOf(f.db, f.course, ids[cat]))!
    await addTeamMember(f.db, f.course, team2.id, ids[ann])
    await setTeamRepository(f.db, team2.id, { id: 100, owner: "Cyber-OOP-69", name: "team-2" }, ids[cat], { replace: false })
    tags["Cyber-OOP-69/team-2"] = SHA2
    expect((await send(ann)).status).toBe(201)
    // Ben (still Team 1) keeps Team 1's send, checked; both sends are checked.
    await work()
    await work()
    expect(downloads.sort()).toEqual([SHA1, SHA2])
    const bens = (await call(MINE as Handler, ben)).body.submissions
    expect(bens).toHaveLength(1)
    expect(bens[0]).toMatchObject({ status: "checked", counted: true, commit: { sha: SHA1 } })
  })

  it("a missing tag tells the Team how to push it and records nothing", async () => {
    delete tags["Cyber-OOP-69/team-1"]
    const res = await send(ann)
    expect(res.status).toBe(422)
    expect(res.body.error).toBe("ไม่พบ tag m1 ใน repo ให้สั่ง git tag m1 แล้ว git push origin m1")
    expect((await call(MINE as Handler, ann)).body.submissions).toEqual([])
  })

  it("no Team → told to contact staff; GitHub down → 502; an upload is refused", async () => {
    const none = await send(cat)
    expect(none.status).toBe(403)
    expect(none.body.error).toBe("ยังไม่มีทีม — ติดต่อผู้สอน")
    githubDown = true
    expect((await send(ann)).status).toBe(502)
    const form = new FormData()
    form.set("lab.cpp", new File(["x"], "lab.cpp"))
    const r = new NextRequest("http://localhost/api/x", { method: "POST", body: form })
    r.cookies.set("session", sessionFor(ann))
    expect((await (SUBMIT as Handler)(r, ctx())).status).toBe(400)
  })

  it("GitHub down while checking → the run is retried, not failed", async () => {
    await send(ann)
    githubDown = true
    expect((await work())?.outcome).toBe("retry")
    githubDown = false
    expect((await work())?.outcome).toBe("done")
  })

  it("a repository that escapes its folder → the submission records an error", async () => {
    tarballs[SHA1] = makeTarball([{ name: "../../etc/x", data: "pwn" }])
    await send(ann)
    expect((await work())?.outcome).toBe("error")
    const sub = (await call(MINE as Handler, ann)).body.submissions[0]
    expect(sub.status).toBe("error")
  })

  it("a closed window refuses; after the Due Date the send is late", async () => {
    await call(SET_WINDOWS as Handler, f.ins.email, {
      method: "PUT",
      body: { windows: [{ groupKey: "1", opensAt: ago(3 * HOUR), dueAt: ago(2 * HOUR), closesAt: later(HOUR) }] },
    })
    expect((await send(ann)).status).toBe(201)
    expect((await call(MINE as Handler, ben)).body.submissions[0].isLate).toBe(true)
    await call(SET_WINDOWS as Handler, f.ins.email, {
      method: "PUT",
      body: { windows: [{ groupKey: "1", opensAt: ago(3 * HOUR), dueAt: ago(2 * HOUR), closesAt: ago(HOUR) }] },
    })
    expect((await send(ann)).status).toBe(403)
  })

  // #216: commits counted per member by GitHub account; `commits.mine` scored per Student.
  it("counts commits per member by GitHub account; a per-Student item scores each member by their own", async () => {
    await linkGitHubAccount(f.db, ids[ann], { id: 501, login: "ann-gh" })
    await linkGitHubAccount(f.db, ids[ben], { id: 502, login: "ben-gh" })
    authors[SHA1] = [501, 501, 502, null, 777]
    await send(ann)
    await work()
    const sid = (await call(MINE as Handler, ann)).body.submissions[0].id
    const record = (await getLabSubmission(f.db, labId, sid))!
    expect(record.result?.commits).toEqual({ by_member: { [ids[ann]]: 2, [ids[ben]]: 1 }, unknown_author: 1 })
    expect(record.result?.member_score).toEqual({ [ids[ann]]: { R5: 1 }, [ids[ben]]: { R5: 0 } })
    expect(record.result?.auto_score).not.toHaveProperty("R5")

    // Each member sees the Team's counts, the unknown-author count, and their own R5.
    const asAnn = (await call(ONE as Handler, ann, { params: { sid: String(sid) } })).body.submission.result
    const asBen = (await call(ONE as Handler, ben, { params: { sid: String(sid) } })).body.submission.result
    expect(asAnn.commits).toEqual({
      members: [
        { userId: ids[ann], name: ann, count: 2 },
        { userId: ids[ben], name: ben, count: 1 },
      ],
      unknownAuthor: 1,
    })
    const r5 = (r: { rubric: { id: string; auto: { earned: number } | null }[] }) => r.rubric.find((i) => i.id === "R5")!.auto!.earned
    expect(r5(asAnn)).toBe(1)
    expect(r5(asBen)).toBe(0)
    expect(asAnn.autoTotal - asBen.autoTotal).toBe(1)
    // A member's score = the Team's items + their own; the lists agree.
    const mine = async (email: string) => (await call(MINE as Handler, email)).body.submissions[0].autoTotal
    expect(await mine(ann)).toBe(asAnn.autoTotal)
    expect(await mine(ben)).toBe(asBen.autoTotal)
    const counted = await listCountedSubmissions(f.db, labId)
    expect(counted.get(ids[ann])!.autoTotal).toBe(asAnn.autoTotal)
    expect(counted.get(ids[ben])!.autoTotal).toBe(asBen.autoTotal)
    // A Student outside the Team sees none of it.
    expect((await call(ONE as Handler, cat, { params: { sid: String(sid) } })).status).toBe(404)
  })

  it("a member with no GitHub Link is counted 0; a regrade counts again (a Link added since counts)", async () => {
    authors[SHA1] = [501, 501]
    await send(ann)
    await work()
    const sid = (await call(MINE as Handler, ann)).body.submissions[0].id
    expect((await getLabSubmission(f.db, labId, sid))!.result?.commits?.by_member[ids[ann]]).toBe(0)
    await linkGitHubAccount(f.db, ids[ann], { id: 501, login: "ann-gh" })
    const lab = await f.db.query<{ current_version_id: number }>(`SELECT current_version_id FROM labs WHERE id = $1`, [labId])
    await enqueueRegrades(f.db, labId, lab.rows[0].current_version_id, new Date())
    await work()
    expect((await getLabSubmission(f.db, labId, sid, ids[ann]))!.result).toMatchObject({
      commits: { by_member: { [ids[ann]]: 2 } },
      auto_score: { R5: 1 },
    })
  })

  // #217: the tag banner, looked up once on page load, and the staff filter.
  const bannerFor = async (email: string) => {
    const student = (await resolveStudentLab(f.db, f.course, ids[email], String(labId), new Date()))!
    return studentTagBanner(f.db, f.course, student, ids[email])
  }

  it("tag banner: tag but no send → not-sent; tag moved past the counted commit → moved; matching or no tag → none", async () => {
    expect(await bannerFor(ann)).toEqual({ kind: "not-sent", tag: "m1" })
    await send(ann)
    expect(await bannerFor(ben)).toBeNull()
    tags["Cyber-OOP-69/team-1"] = SHA2
    expect(await bannerFor(ben)).toEqual({ kind: "moved", tag: "m1" })
    delete tags["Cyber-OOP-69/team-1"]
    expect(await bannerFor(ann)).toBeNull()
    expect(await bannerFor(cat)).toBeNull() // no Team
  })

  it("a GitHub error hides the banner; a closed window shows none", async () => {
    githubDown = true
    expect(await bannerFor(ann)).toBeNull()
    githubDown = false
    const closed = { opensAt: ago(3 * HOUR), dueAt: ago(2 * HOUR), closesAt: ago(HOUR) }
    await call(SET_WINDOWS as Handler, f.ins.email, { method: "PUT", body: { windows: [{ groupKey: "1", ...closed }] } })
    expect(await bannerFor(ann)).toBeNull()
  })

  it("staff see which Teams have sent each GitHub Milestone (the ยังไม่ส่ง filter)", async () => {
    await createTeams(f.db, f.course, [[ids[cat]]])
    const team1 = (await getTeamOf(f.db, f.course, ids[ann]))!.id
    expect(await listMilestoneSends(f.db, f.course)).toEqual([{ labId, title: expect.any(String), tagName: "m1", sentTeamIds: [] }])
    await send(ben)
    expect((await listMilestoneSends(f.db, f.course))[0].sentTeamIds).toEqual([team1])
  })
})
