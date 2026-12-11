import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { NextRequest, type NextResponse } from "next/server"
import { PUT as SET_WINDOWS } from "./windows/route"
import { POST as SUBMIT } from "./submit/route"
import { PUT as SET_OWN } from "./extensions/[userId]/route"
import { GET as LIST } from "./team-extensions/route"
import { PUT as SET, DELETE as REMOVE } from "./team-extensions/[teamId]/route"
import { GET as REVIEW } from "./review/route"
import { GET as OWN_LIST } from "./extensions/route"
import { GET as LABS } from "../route"
import { courseFixture, setTestDb, sessionFor, type CourseFixture } from "@/lib/test-support/db"
import { updateCourse } from "@/lib/courses/repository"
import { assignRole, createUser } from "@/lib/users/repository"
import { createEnrollment } from "@/lib/enrollments/repository"
import { listLogs } from "@/lib/logs"
import { parseLabPack } from "@/lib/labs/pack"
import { createLab, setLabCategory } from "@/lib/labs/repository"
import { processNextRun } from "@/lib/labs/queue"
import { createTeams, getTeamOf } from "@/lib/teams/repository"
import { fakeLabRunner, samplePackZip } from "@/lib/test-support/lab"

type Handler = (req: NextRequest, ctx: { params: Promise<never> }) => Promise<NextResponse>

const HOUR = 3_600_000
const ago = (ms: number) => new Date(Date.now() - ms).toISOString()
const later = (ms: number) => new Date(Date.now() + ms).toISOString()

// A Team's Lab Extension (#218): on a Project Milestone, one window for every member.
describe("Lab Extension for a whole Team (#218)", () => {
  let f: CourseFixture
  let labId: number
  let teamId: number
  const ids: Record<string, number> = {}
  const ann = "ann@kmitl.ac.th" // Team 1
  const ben = "ben@kmitl.ac.th" // Team 1
  const cat = "cat@kmitl.ac.th" // no Team

  const ctx = (extra: Record<string, string> = {}) => ({
    params: Promise.resolve({
      code: f.course.code,
      year: String(f.course.year),
      semester: String(f.course.semester),
      lid: String(labId),
      ...extra,
    }) as Promise<never>,
  })
  const req = (email: string, init: { method?: string; body?: BodyInit } = {}) => {
    const r = new NextRequest("http://localhost/api/x", init)
    r.cookies.set("session", sessionFor(email))
    return r
  }
  async function call(handler: Handler, email: string, opts: { method?: string; body?: unknown; params?: Record<string, string> } = {}) {
    const res = await handler(
      req(email, { method: opts.method ?? "GET", body: opts.body === undefined ? undefined : JSON.stringify(opts.body) }),
      ctx(opts.params)
    )
    return { status: res.status, body: await res.json() }
  }
  async function submit(email: string) {
    const form = new FormData()
    form.set("lab.cpp", new File(["int main() {}\n"], "lab.cpp"))
    return (await (SUBMIT as Handler)(req(email, { method: "POST", body: form }), ctx())).status
  }
  const extendTeam = (body: unknown, actor = f.ins.email, id = teamId) =>
    call(SET as Handler, actor, { method: "PUT", body, params: { teamId: String(id) } })
  const removeTeam = (actor = f.ins.email) => call(REMOVE as Handler, actor, { method: "DELETE", params: { teamId: String(teamId) } })
  const lastLog = async () => (await listLogs(f.db, { page: 1, pageSize: 1 })).logs[0]
  const open = { opensAt: ago(HOUR), dueAt: later(HOUR), closesAt: later(2 * HOUR), reason: "ทีมป่วยทั้งทีม" }

  async function enrol(email: string, idCode: string) {
    const u = await createUser(f.db, { email, name: email, idCode })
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
    await enrol(ann, "65010001")
    await enrol(ben, "65010002")
    await enrol(cat, "65010003")
    await createTeams(f.db, f.course, [[ids[ann], ids[ben]]])
    teamId = (await getTeamOf(f.db, f.course, ids[ann]))!.id
    const parsed = parseLabPack(samplePackZip())
    if (!parsed.ok) throw new Error("pack")
    labId = (await createLab(f.db, f.course, { weekId: null, bundle: parsed, createdBy: f.ins.id })).labId
    await setLabCategory(f.db, f.course, labId, "project")
    await processNextRun(f.db, fakeLabRunner(), new Date()) // the Fixtures run
    // The Group's window has closed.
    const closed = { groupKey: "1", opensAt: ago(3 * HOUR), dueAt: ago(2 * HOUR), closesAt: ago(HOUR) }
    expect((await call(SET_WINDOWS as Handler, f.ins.email, { method: "PUT", body: { windows: [closed] } })).status).toBe(200)
  })
  afterEach(() => setTestDb(null))

  it("manager only (TA 403, Student 404); only on a Project Milestone; an unknown Team → 404", async () => {
    for (const [handler, opts] of [
      [LIST, {}],
      [SET, { method: "PUT", body: open, params: { teamId: String(teamId) } }],
      [REMOVE, { method: "DELETE", params: { teamId: String(teamId) } }],
    ] as [Handler, { method?: string; body?: unknown; params?: Record<string, string> }][]) {
      expect((await call(handler, f.ta.email, opts)).status).toBe(403)
      expect((await call(handler, ann, opts)).status).toBe(404)
    }
    expect((await extendTeam(open, f.ins.email, 99999)).status).toBe(404)
    expect((await extendTeam({ ...open, reason: "" })).status).toBe(400)
    await setLabCategory(f.db, f.course, labId, "lab")
    const notProject = await extendTeam(open)
    expect(notProject.status).toBe(400)
    expect(notProject.body.error).toBe("ขยายเวลาทั้งทีมได้เฉพาะ Lab หมวด Project")
  })

  it("every member's send is judged by the Team's window; others keep their Group's; logged", async () => {
    expect(await submit(ann)).toBe(403)
    const res = await extendTeam(open)
    expect(res.status).toBe(200)
    expect(res.body.extensions).toEqual([
      expect.objectContaining({ teamId, teamNo: 1, reason: "ทีมป่วยทั้งทีม", state: "open", groupLabel: "กลุ่ม 1" }),
    ])
    expect(res.body.extensions[0].members).toBe("65010001 ann@kmitl.ac.th, 65010002 ben@kmitl.ac.th")
    expect(await lastLog()).toMatchObject({ action: "lab.extension", targetId: labId })
    expect((await lastLog())?.detail).toMatch(/^ขยายเวลา ทีม 1: เปิด .+ เหตุผล: ทีมป่วยทั้งทีม$/)
    expect(await submit(ann)).toBe(201)
    expect(await submit(ben)).toBe(201)
    expect(await submit(cat)).toBe(403)
    const rows = (await call(REVIEW as Handler, f.ins.email)).body.rows as { userId: number; extended: boolean }[]
    expect(rows.filter((r) => r.extended).map((r) => r.userId).sort()).toEqual([ids[ann], ids[ben]].sort())
  })

  it("the Team's window wins over a member's own Extension", async () => {
    const own = { opensAt: ago(3 * HOUR), closesAt: ago(2 * HOUR), reason: "ลาป่วย" }
    expect((await call(SET_OWN as Handler, f.ins.email, { method: "PUT", body: own, params: { userId: String(ids[ann]) } })).status).toBe(200)
    expect(await submit(ann)).toBe(403)
    await extendTeam(open)
    expect(await submit(ann)).toBe(201)
  })

  it("changed keeping what isn't sent; removed → the Group's window again; removing none → 404", async () => {
    await extendTeam(open)
    const changed = await extendTeam({ reason: "เลื่อน" })
    expect(changed.body.extensions[0]).toMatchObject({ reason: "เลื่อน", state: "open" })
    const removed = await removeTeam()
    expect(removed.status).toBe(200)
    expect(removed.body.extensions).toEqual([])
    expect((await lastLog())?.detail).toBe("ยกเลิกการขยายเวลา ทีม 1")
    expect(await submit(ann)).toBe(403)
    expect((await removeTeam()).status).toBe(404)
    expect((await call(LIST as Handler, f.ins.email)).body.teams).toEqual([
      expect.objectContaining({ teamId, teamNo: 1 }),
    ])
  })

  it("the Student's Lab list honours it; the own-Extensions card marks a member it overrides", async () => {
    const own = { opensAt: ago(3 * HOUR), closesAt: ago(2 * HOUR), reason: "ลาป่วย" }
    await call(SET_OWN as Handler, f.ins.email, { method: "PUT", body: own, params: { userId: String(ids[ann]) } })
    const stateOf = async (email: string) =>
      ((await call(LABS as Handler, email)).body.labs as { id: number; state: string }[]).find((l) => l.id === labId)?.state
    expect(await stateOf(ben)).not.toBe("open")
    await extendTeam(open)
    expect(await stateOf(ann)).toBe("open")
    expect(await stateOf(ben)).toBe("open")
    expect(await stateOf(cat)).not.toBe("open")
    const rows = (await call(OWN_LIST as Handler, f.ins.email)).body.extensions as { userId: number; byTeam: boolean }[]
    expect(rows).toEqual([expect.objectContaining({ userId: ids[ann], byTeam: true })])
  })

  it("a Lab switched back to หมวด Lab no longer applies the Team's", async () => {
    await extendTeam(open)
    await setLabCategory(f.db, f.course, labId, "lab")
    expect(await submit(ann)).toBe(403)
  })
})
