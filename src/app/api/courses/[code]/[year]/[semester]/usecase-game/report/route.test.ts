import { describe, it, expect, beforeEach, afterEach } from "vitest"
import * as XLSX from "xlsx"
import { NextRequest } from "next/server"
import { GET as REPORT } from "./route"
import { GET as HISTORY } from "./students/[userId]/route"
import { GET as EXPORT } from "./export/route"
import { courseFixture, setTestDb, sessionFor, setDisabledFeatures } from "@/lib/test-support/db"
import type { CourseFixture } from "@/lib/test-support/db"
import { seedStudent } from "@/lib/test-support/quiz"
import { saveGameCheck } from "@/lib/usecase-game/repository"
import type { CheckRecord } from "@/lib/usecase-game/check-record"

// The Use Case Game report (#14): staff see each Student's first passing run
// per scenario and the class's mistakes by spot, refreshed during class.
describe("/api/courses/[code]/[year]/[semester]/usecase-game/report", () => {
  let f: CourseFixture
  let anna: { id: number; email: string; name: string }
  let ben: { id: number; email: string }
  let cara: { id: number; email: string }

  const course = () => ({ code: f.course.code, year: String(f.course.year), semester: String(f.course.semester) })
  function req(email: string, query = "") {
    const r = new NextRequest(`http://localhost/api/x${query}`)
    r.cookies.set("session", sessionFor(email))
    return r
  }
  const report = async (email: string, query = "") => REPORT(req(email, query), { params: Promise.resolve(course()) })
  const history = async (email: string, userId: number) =>
    HISTORY(req(email), { params: Promise.resolve({ ...course(), userId: String(userId) }) })

  const BTN = { spot: "piece:btn", kind: "extra" as const, label: "กดปุ่มยืนยันการจอง" }
  const PAIR = { spot: "pair:book|pt", kind: "missing" as const, label: "ผู้ป่วย – จองนัดหมาย" }
  let at = Date.parse("2026-06-01T09:00:00.000Z")
  /** One check of a Student; checks of a run come in order. */
  async function check(who: { id: number }, run: number, no: number, over: Partial<CheckRecord> = {}) {
    at += 60_000
    await saveGameCheck(f.db, f.course, who.id, {
      scenario: "clinic",
      level: 1,
      runNo: run,
      checkNo: no,
      checkedAt: new Date(at).toISOString(),
      passed: false,
      mistakes: [],
      revealsUsed: 0,
      ...over,
    })
  }

  beforeEach(async () => {
    f = await courseFixture()
    setTestDb(f.db)
    anna = await seedStudent(f.db, f.course, "1")
    ben = await seedStudent(f.db, f.course, "2")
    cara = await seedStudent(f.db, f.course, "1")
    // Anna: run 1 passes on check 3 with one reveal; run 2 (a replay) passes on check 1.
    await check(anna, 1, 1, { mistakes: [BTN, PAIR] })
    await check(anna, 1, 2, { mistakes: [BTN] })
    await check(anna, 1, 3, { passed: true, revealsUsed: 1 })
    await check(anna, 2, 1, { passed: true })
    // Ben is stuck: two checks, still wrong at the button.
    await check(ben, 1, 1, { mistakes: [BTN] })
    await check(ben, 1, 2, { mistakes: [BTN, PAIR] })
    // Cara hasn't played. Ben also tried the shop.
    await check(ben, 1, 1, { scenario: "shop", level: 2, mistakes: [{ spot: "piece:cart", kind: "extra", label: "ตะกร้า" }] })
  })
  afterEach(() => setTestDb(null))

  it("per Student: the first passing run's checks and reveals, and how many replays", async () => {
    const res = await report(f.ins.email)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.scenarios).toEqual([
      { id: "clinic", level: 1 },
      { id: "shop", level: 2 },
    ])
    const row = (id: number) => body.students.find((s: { userId: number }) => s.userId === id)
    expect(row(anna.id).results.clinic).toEqual({ passed: true, checks: 3, reveals: 1, replays: 1, checksMade: 4 })
    expect(row(ben.id).results.clinic).toEqual({ passed: false, checks: null, reveals: null, replays: 0, checksMade: 2 })
    expect(row(ben.id).results.shop).toMatchObject({ passed: false, checksMade: 1 })
    // Everyone on the roster is listed, a Student who hasn't played too.
    expect(row(cara.id).results).toEqual({})
    expect(body.students).toHaveLength(3)
  })

  it("the class's mistakes by spot count every Student wrong there, passed or not, most first", async () => {
    const body = await (await report(f.ins.email)).json()
    expect(body.mistakes).toEqual([
      { scenario: "clinic", spot: "piece:btn", label: "กดปุ่มยืนยันการจอง", students: 2, times: 4 },
      { scenario: "clinic", spot: "pair:book|pt", label: "ผู้ป่วย – จองนัดหมาย", students: 2, times: 2 },
      { scenario: "shop", spot: "piece:cart", label: "ตะกร้า", students: 1, times: 1 },
    ])
  })

  it("filters the class's mistakes to one scenario", async () => {
    const body = await (await report(f.ins.email, "?scenario=shop")).json()
    expect(body.mistakes.map((m: { spot: string }) => m.spot)).toEqual(["piece:cart"])
  })

  it("counts only Students on the roster — a staff member's own play stays out", async () => {
    await check(f.ins, 1, 1, { mistakes: [BTN] })
    const body = await (await report(f.ins.email)).json()
    expect(body.mistakes[0]).toMatchObject({ spot: "piece:btn", students: 2 })
    expect(body.students.map((s: { userId: number }) => s.userId)).not.toContain(f.ins.id)
  })

  it("a TA reads it too", async () => {
    expect((await report(f.ta.email)).status).toBe(200)
  })

  it("a Student can't open it, nor anyone's history", async () => {
    expect((await report(anna.email)).status).toBe(403)
    expect((await history(anna.email, anna.id)).status).toBe(403)
  })

  it("404s while the Use Case Game is switched off", async () => {
    await setDisabledFeatures(f.db, f.course, ["usecase-game"])
    expect((await report(f.ins.email)).status).toBe(404)
  })

  it("a Student's history: every check, oldest first, with its mistakes", async () => {
    const res = await history(f.ins.email, ben.id)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.checks.map((c: CheckRecord) => [c.scenario, c.runNo, c.checkNo])).toEqual([
      ["clinic", 1, 1],
      ["clinic", 1, 2],
      ["shop", 1, 1],
    ])
    expect(body.checks[1].mistakes).toEqual([BTN, PAIR])
  })

  it("no history for someone not on the roster", async () => {
    expect((await history(f.ins.email, f.ta.id)).status).toBe(404)
    expect((await history(f.ins.email, 999_999)).status).toBe(404)
  })

  it("exports an .xlsx with the per-Student, mistakes and history sheets", async () => {
    const res = await EXPORT(req(f.ins.email), { params: Promise.resolve(course()) })
    expect(res.status).toBe(200)
    expect(res.headers.get("content-type")).toContain("spreadsheetml")
    const wb = XLSX.read(new Uint8Array(await res.arrayBuffer()), { type: "array" })
    expect(wb.SheetNames).toEqual(["รายคน", "จุดผิดรวม", "ประวัติรอบตรวจ"])
    const people = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets["รายคน"], { header: 1 })
    expect(people).toHaveLength(4) // header + 3 Students
    // Anna's clinic: passed on check 3 of her first run, one reveal, one replay.
    const annaRow = people.find((row) => row[1] === anna.name)!
    expect(annaRow.slice(3, 7)).toEqual(["ผ่าน", 3, 1, 1])
    const spots = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets["จุดผิดรวม"], { header: 1 })
    expect(spots[1]).toEqual(["clinic", "กดปุ่มยืนยันการจอง", 2, 4])
    expect((await EXPORT(req(anna.email), { params: Promise.resolve(course()) })).status).toBe(403)
  })
})
