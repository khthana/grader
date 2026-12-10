import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { NextRequest } from "next/server"
import { GET, POST } from "./route"
import { PUT } from "./members/[userId]/route"
import { courseFixture, setDisabledFeatures, setTestDb, sessionFor, type CourseFixture } from "@/lib/test-support/db"
import { createUser, assignRole } from "@/lib/users/repository"
import { createEnrollment } from "@/lib/enrollments/repository"
import { updateCourse } from "@/lib/courses/repository"
import { linkGitHubAccount } from "@/lib/github/links"
import { getTeamOf, listTeams } from "@/lib/teams/repository"
import { listLogs } from "@/lib/logs"

const BASE = "http://localhost/api/courses/C01/2567/1/teams"
const slug = { params: Promise.resolve({ code: "C01", year: "2567", semester: "1" }) }
const memberParams = (userId: number | string) => ({
  params: Promise.resolve({ code: "C01", year: "2567", semester: "1", userId: String(userId) }),
})

function req(method: string, url: string, email: string, body?: unknown) {
  const r = new NextRequest(url, { method, body: body === undefined ? undefined : JSON.stringify(body) })
  r.cookies.set("session", sessionFor(email))
  return r
}

describe("Teams (#211)", () => {
  let f: CourseFixture
  const ids: Record<string, number> = {}

  async function student(sid: string, group: string | null) {
    const u = await createUser(f.db, { email: `${sid}@kmitl.ac.th`, name: `S${sid}`, idCode: sid })
    await assignRole(f.db, u.id, "Student")
    await createEnrollment(f.db, { courseCode: "C01", courseYear: 2567, courseSemester: 1, userId: u.id, studyGroup: group })
    ids[sid] = u.id
  }

  const paste = (text: string, email = f.ins.email) => POST(req("POST", BASE, email, { text }), slug)
  const move = (sid: string, teamId: number | null, email = f.ins.email) =>
    PUT(req("PUT", `${BASE}/members/${ids[sid]}`, email, { teamId }), memberParams(ids[sid]))

  beforeEach(async () => {
    f = await courseFixture()
    setTestDb(f.db)
    // Labs (and so Teams) are C++ only.
    await updateCourse(f.db, f.course, { nameTh: f.course.nameTh, nameEn: f.course.nameEn, language: "cpp" })
    for (const sid of ["66010001", "66010002", "66010003", "66010004"]) await student(sid, "1")
    await student("66010005", "2")
    await linkGitHubAccount(f.db, ids["66010001"], { id: 1, login: "alice" })
  })

  afterEach(() => setTestDb(null))

  it("creates a Team per valid line and reports each invalid line with its reason", async () => {
    const res = await paste("66010001 66010002\n66010003 66010005\n66019999\n66010004")
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      created: [1, 2],
      problems: [
        { lineNo: 2, line: "66010003 66010005", reason: "สมาชิกอยู่ต่างกลุ่มเรียน (กลุ่ม 1, กลุ่ม 2)" },
        { lineNo: 3, line: "66019999", reason: "ไม่ได้ลงทะเบียนในรายวิชานี้: 66019999" },
      ],
    })
    const teams = await listTeams(f.db, f.course)
    expect(teams.map((t) => [t.teamNo, t.members.map((m) => m.sid)])).toEqual([
      [1, ["66010001", "66010002"]],
      [2, ["66010004"]],
    ])

    const again = await (await paste("66010002 66010003")).json()
    expect(again).toEqual({ created: [], problems: [{ lineNo: 1, line: "66010002 66010003", reason: "อยู่ในทีมอื่นแล้ว: 66010002" }] })

    const { logs } = await listLogs(f.db, { action: "team.create", page: 1, pageSize: 10 })
    expect(logs.map((l) => l.detail).sort()).toEqual(["ทีม 1: 66010001, 66010002", "ทีม 2: 66010004"])
  })

  it("lists Teams for staff with each member's Group and GitHub Link", async () => {
    await paste("66010001 66010002")
    const res = await GET(req("GET", BASE, f.ins.email), slug)
    expect(res.status).toBe(200)
    const { teams } = await res.json()
    expect(teams).toEqual([
      {
        id: expect.any(Number),
        teamNo: 1,
        members: [
          { userId: ids["66010001"], sid: "66010001", title: null, name: "S66010001", group: "1", groupLabel: "กลุ่ม 1", githubLogin: "alice" },
          { userId: ids["66010002"], sid: "66010002", title: null, name: "S66010002", group: "1", groupLabel: "กลุ่ม 1", githubLogin: null },
        ],
        repository: null,
      },
    ])
  })

  it("moves a Student to another Team within the rules, and removes them", async () => {
    await paste("66010001 66010002\n66010003\n66010005")
    const [t1, t2, t3] = await listTeams(f.db, f.course)

    expect((await move("66010002", t2.id)).status).toBe(200)
    expect((await getTeamOf(f.db, f.course, ids["66010002"]))!.teamNo).toBe(2)

    const otherGroup = await move("66010001", t3.id)
    expect(otherGroup.status).toBe(400)
    expect((await otherGroup.json()).error).toBe("นักศึกษาอยู่กลุ่ม 1 แต่ทีมนี้เป็นกลุ่ม 2")

    expect((await move("66010004", t2.id)).status).toBe(200)
    const full = await move("66010001", t2.id)
    expect(full.status).toBe(400)
    expect((await full.json()).error).toBe("ทีมนี้มีสมาชิกครบ 3 คนแล้ว")

    // The last member leaving deletes the Team.
    expect((await move("66010001", null)).status).toBe(200)
    expect(await getTeamOf(f.db, f.course, ids["66010001"])).toBeNull()
    expect((await listTeams(f.db, f.course)).map((t) => t.id)).not.toContain(t1.id)

    const { logs } = await listLogs(f.db, { action: "team.move", page: 1, pageSize: 10 })
    expect(logs.map((l) => l.detail).sort()).toEqual(["66010002: ทีม 1 → ทีม 2", "66010004: ไม่มีทีม → ทีม 2"])
    const removed = await listLogs(f.db, { action: "team.remove", page: 1, pageSize: 10 })
    expect(removed.logs[0].detail).toBe("66010001 ออกจากทีม 1")
  })

  it("404s a Team or Student of another Course", async () => {
    expect((await move("66010001", 9999)).status).toBe(404)
    const outsider = await createUser(f.db, { email: "x@kmitl.ac.th", name: "X", idCode: "66019999" })
    const res = await PUT(req("PUT", `${BASE}/members/${outsider.id}`, f.ins.email, { teamId: null }), memberParams(outsider.id))
    expect(res.status).toBe(404)
  })

  it("is for the Course's managers only — a TA or Student is refused, and it is part of Labs", async () => {
    for (const email of [f.ta.email, "66010001@kmitl.ac.th"]) {
      expect((await GET(req("GET", BASE, email), slug)).status).toBe(403)
      expect((await paste("66010001", email)).status).toBe(403)
      expect((await move("66010001", null, email)).status).toBe(403)
    }
    await setDisabledFeatures(f.db, f.course, ["lab"])
    expect((await GET(req("GET", BASE, f.ins.email), slug)).status).toBe(404)
  })
})
