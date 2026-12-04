import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { NextRequest, type NextResponse } from "next/server"
import { PUT as SET_WINDOWS } from "./windows/route"
import { POST as SUBMIT } from "./submit/route"
import { GET as ONE } from "./submissions/[sid]/route"
import { GET as TABLE } from "./review/route"
import { GET as STUDENT } from "./review/[userId]/route"
import { PUT as SCORE } from "./submissions/[sid]/manual-scores/route"
import { POST as REUSE } from "./submissions/[sid]/manual-scores/reuse/route"
import { POST as BULK } from "./manual-scores/bulk/route"
import { GET as LOG } from "./submissions/[sid]/logs/[log]/route"
import { courseFixture, setTestDb, sessionFor } from "@/lib/test-support/db"
import type { CourseFixture } from "@/lib/test-support/db"
import { updateCourse } from "@/lib/courses/repository"
import { assignRole, createUser } from "@/lib/users/repository"
import { createEnrollment } from "@/lib/enrollments/repository"
import { listLogs } from "@/lib/logs"
import { parseLabPack } from "@/lib/labs/pack"
import { createLab } from "@/lib/labs/repository"
import { processNextRun } from "@/lib/labs/queue"
import { fakeLabRunner } from "@/lib/test-support/lab"

type Handler = (req: NextRequest, ctx: { params: Promise<never> }) => Promise<NextResponse>

const HOUR = 3_600_000
const ago = (ms: number) => new Date(Date.now() - ms).toISOString()
const later = (ms: number) => new Date(Date.now() + ms).toISOString()

describe("Lab review — class table, manual scores, reuse, bulk (#162)", () => {
  let f: CourseFixture
  let labId: number
  const ids: Record<string, number> = {}
  const ann = "ann@kmitl.ac.th"
  const ben = "ben@kmitl.ac.th"
  const cat = "cat@kmitl.ac.th"

  const ctx = (extra: Record<string, string> = {}) => ({
    params: Promise.resolve({
      code: f.course.code,
      year: String(f.course.year),
      semester: String(f.course.semester),
      lid: String(labId),
      ...extra,
    }) as Promise<never>,
  })
  const req = (email: string, init: { method?: string; body?: BodyInit; url?: string } = {}) => {
    const r = new NextRequest(init.url ?? "http://localhost/api/x", init)
    r.cookies.set("session", sessionFor(email))
    return r
  }
  async function call(
    handler: Handler,
    email: string,
    opts: { method?: string; body?: unknown; params?: Record<string, string>; url?: string } = {}
  ) {
    const res = await handler(
      req(email, {
        method: opts.method ?? "GET",
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
        url: opts.url,
      }),
      ctx(opts.params)
    )
    return { status: res.status, body: await res.json() }
  }
  async function submit(email: string, text: string): Promise<number> {
    const form = new FormData()
    form.set("lab.cpp", new File([text], "lab.cpp"))
    const res = await (SUBMIT as Handler)(req(email, { method: "POST", body: form }), ctx())
    expect(res.status).toBe(201)
    return (await res.json()).submissions[0].id
  }
  const check = () => processNextRun(f.db, fakeLabRunner(), new Date())
  const lastLog = async () => (await listLogs(f.db, { page: 1, pageSize: 1 })).logs[0]
  const score = (email: string, sid: number, body: unknown) =>
    call(SCORE as Handler, email, { method: "PUT", body, params: { sid: String(sid) } })
  const studentPage = (userId: number, sid?: number) =>
    call(STUDENT as Handler, f.ins.email, {
      params: { userId: String(userId) },
      url: sid === undefined ? undefined : `http://localhost/api/x?sid=${sid}`,
    })

  async function enrol(email: string, idCode: string, studyGroup: string | null) {
    const u = await createUser(f.db, { email, name: email, idCode })
    await assignRole(f.db, u.id, "Student")
    await createEnrollment(f.db, {
      courseCode: f.course.code,
      courseYear: f.course.year,
      courseSemester: f.course.semester,
      userId: u.id,
      studyGroup,
    })
    ids[email] = u.id
  }

  // No printf, has std::string, ends in a comment → no hints.
  const CLEAN = "#include <string>\nstd::string s;\nint main() {}\n// ใช้ string เก็บชื่อ\n"
  // printf on line 2 → the printf hint (+ no string, no tail comment).
  const PRINTF = "#include <cstdio>\nint main() { printf(\"x\"); }\n"

  beforeEach(async () => {
    f = await courseFixture()
    setTestDb(f.db)
    await updateCourse(f.db, f.course, { nameTh: f.course.nameTh, nameEn: f.course.nameEn, language: "cpp" })
    await enrol(ann, "65010001", "1")
    await enrol(ben, "65010002", "1")
    await enrol(cat, "65010003", null)
    const parsed = parseLabPack((await import("@/lib/test-support/lab")).samplePackZip())
    if (!parsed.ok) throw new Error("pack")
    labId = (await createLab(f.db, f.course, { weekId: null, bundle: parsed, createdBy: f.ins.id })).labId
    await check() // the Fixtures run
    const open = { opensAt: ago(HOUR), dueAt: later(HOUR), closesAt: later(2 * HOUR) }
    const res = await call(SET_WINDOWS as Handler, f.ins.email, {
      method: "PUT",
      body: { windows: [{ groupKey: "1", ...open }, { groupKey: "", ...open }] },
    })
    expect(res.status).toBe(200)
  })
  afterEach(() => setTestDb(null))

  it("TA → 403 and Students → 404 on every review route", async () => {
    const sid = await submit(ann, CLEAN)
    await check()
    const s = { sid: String(sid) }
    const routes: [Handler, { method?: string; body?: unknown; params?: Record<string, string> }][] = [
      [TABLE as Handler, {}],
      [STUDENT as Handler, { params: { userId: String(ids[ann]) } }],
      [SCORE as Handler, { method: "PUT", body: { scores: { R5: 2 } }, params: s }],
      [REUSE as Handler, { method: "POST", params: s }],
      [BULK as Handler, { method: "POST", body: { submissionIds: [sid] } }],
      [LOG as Handler, { params: { ...s, log: "build" } }],
    ]
    for (const [handler, opts] of routes) {
      expect((await call(handler, f.ta.email, opts)).status).toBe(403)
      expect((await call(handler, ann, opts)).status).toBe(404)
    }
  })

  it("the class table: one row per Student, state, hints, build and late; filterable fields", async () => {
    const a = await submit(ann, PRINTF)
    await submit(ben, CLEAN)
    await check()
    // ben's is still queued; cat hasn't submitted
    const res = await call(TABLE as Handler, f.ins.email)
    expect(res.status).toBe(200)
    expect(res.body.items.map((i: { id: string }) => i.id)).toEqual(["R2", "R5"])
    const rows = Object.fromEntries(res.body.rows.map((r: { userId: number }) => [r.userId, r]))
    expect(rows[ids[ann]]).toMatchObject({
      idCode: "65010001",
      groupKey: "1",
      submissionId: a,
      isLate: false,
      status: "checked",
      hintCount: 3,
      buildFailed: false,
      manualTotal: null,
      state: "pending",
    })
    expect(rows[ids[ben]]).toMatchObject({ status: "queued", hintCount: null, state: "pending" })
    expect(rows[ids[cat]]).toMatchObject({ submissionId: null, state: "not-submitted" })
  })

  it("scores a submission: per item ≤ its manual points, grader + time stored, logged lab.score", async () => {
    const sid = await submit(ann, CLEAN)
    // not checked yet → 409
    expect((await score(f.ins.email, sid, { scores: { R5: 2 } })).status).toBe(409)
    await check()
    expect((await score(f.ins.email, sid, { scores: { R5: 3 } })).status).toBe(400) // over R5's 2
    expect((await score(f.ins.email, sid, { scores: { R1: 1 } })).status).toBe(400) // R1 has no manual part
    const half = await score(f.ins.email, sid, { scores: { R5: 1 } })
    expect(half.status).toBe(200)
    expect(half.body.manual.scores).toEqual({ R5: 1 })
    expect(half.body.manual.given.R5).toMatchObject({ by: f.ins.id, bulk: false })
    expect((await call(TABLE as Handler, f.ins.email)).body.rows[0]).toMatchObject({ manualTotal: 1, state: "pending" })

    const full = await score(f.ins.email, sid, { scores: { R2: 1, R5: 2 }, comment: "ดีมาก" })
    expect(full.body.manual).toMatchObject({ scores: { R2: 1, R5: 2 }, comment: "ดีมาก" })
    expect(await lastLog()).toMatchObject({
      action: "lab.score",
      targetId: labId,
      detail: `ตรวจ 65010001 (submission ${sid}): R2 1/1, R5 2/2 + คอมเมนต์`,
    })
    expect((await call(TABLE as Handler, f.ins.email)).body.rows[0]).toMatchObject({ manualTotal: 3, state: "reviewed" })
  })

  it("the per-Student page: code with hint lines, hints, tail comment, logs, prev / next", async () => {
    const sid = await submit(ben, PRINTF)
    await check()
    const res = await studentPage(ids[ben])
    expect(res.status).toBe(200)
    expect(res.body.submission.id).toBe(sid)
    expect(res.body.files[0]).toMatchObject({ name: "lab.cpp", hintLines: { 2: ["ยังใช้ printf/scanf"] } })
    // Each raised hint with the rubric item it informs and the lines that raised it.
    expect(res.body.hints).toEqual([
      { id: "printf", label: "ยังใช้ printf/scanf", rubric: "R2", lines: [{ file: "lab.cpp", line: 2 }] },
      { id: "no-string", label: "ไม่พบ std::string", rubric: null, lines: [] },
      { id: "no-tail-comment", label: "ไม่พบคอมเมนต์ท้ายไฟล์", rubric: "R5", lines: [] },
    ])
    expect(res.body.hintedItems).toEqual(["R2", "R5"])
    expect(res.body.tailComment).toBe("")
    expect(res.body.logs.map((l: { id: string }) => l.id)).toContain("build")
    expect(res.body.items.map((i: { id: string }) => i.id)).toEqual(["R2", "R5"])
    expect(res.body).toMatchObject({ prevUserId: ids[ann], nextUserId: ids[cat], reviewed: false, earlier: null })

    // a Student who hasn't submitted still has a page
    expect((await studentPage(ids[cat])).body).toMatchObject({ submission: null, prevUserId: ids[ben], nextUserId: null })
    // not on the roster / another Student's submission → 404
    expect((await studentPage(f.ta.id)).status).toBe(404)
    expect((await studentPage(ids[ann], sid)).status).toBe(404)
  })

  it("a new submission → รอตรวจ with the earlier points shown; ใช้คะแนนเดิม only when hints + tail comment match", async () => {
    const first = await submit(ann, CLEAN)
    await check()
    await score(f.ins.email, first, { scores: { R2: 1, R5: 2 }, comment: "ok" })

    const same = await submit(ann, CLEAN.replace("int main() {}", "int main() { return 0; }"))
    await check()
    expect((await call(TABLE as Handler, f.ins.email)).body.rows[0]).toMatchObject({
      submissionId: same,
      state: "pending",
      manualTotal: null,
    })
    const page = await studentPage(ids[ann])
    expect(page.body.earlier).toMatchObject({ id: first, scores: { R2: 1, R5: 2 }, comment: "ok", canReuse: true })

    const reuse = await call(REUSE as Handler, f.ins.email, { method: "POST", params: { sid: String(same) } })
    expect(reuse.status).toBe(200)
    expect(reuse.body.manual).toMatchObject({ scores: { R2: 1, R5: 2 }, comment: "ok" })
    expect(await lastLog()).toMatchObject({
      action: "lab.score",
      detail: `ใช้คะแนนเดิม 65010001 (submission ${first} → ${same}): R2 1/1, R5 2/2`,
    })
    expect((await call(TABLE as Handler, f.ins.email)).body.rows[0]).toMatchObject({ state: "reviewed" })

    // a different tail comment → can't reuse
    const changed = await submit(ann, CLEAN.replace("// ใช้ string เก็บชื่อ", "// อีกแบบ"))
    await check()
    expect((await studentPage(ids[ann])).body.earlier).toMatchObject({ id: same, canReuse: false })
    expect((await call(REUSE as Handler, f.ins.email, { method: "POST", params: { sid: String(changed) } })).status).toBe(409)
    // an earlier submission can still be opened by ?sid=
    expect((await studentPage(ids[ann], first)).body.submission.id).toBe(first)
  })

  it("nothing earlier to reuse → 409", async () => {
    const sid = await submit(ann, CLEAN)
    await check()
    expect((await call(REUSE as Handler, f.ins.email, { method: "POST", params: { sid: String(sid) } })).status).toBe(409)
  })

  it("bulk: full manual points on every selected submission, all or nothing, one log", async () => {
    const a = await submit(ann, CLEAN)
    const b = await submit(ben, PRINTF)
    await check()
    await check()
    const c = await submit(cat, CLEAN) // still queued

    expect((await call(BULK as Handler, f.ins.email, { method: "POST", body: { submissionIds: [] } })).status).toBe(400)
    expect((await call(BULK as Handler, f.ins.email, { method: "POST", body: { submissionIds: [a, a] } })).status).toBe(400)
    expect((await call(BULK as Handler, f.ins.email, { method: "POST", body: { submissionIds: [a, 99999] } })).status).toBe(404)
    expect((await call(BULK as Handler, f.ins.email, { method: "POST", body: { submissionIds: [a, c] } })).status).toBe(409)
    // nothing was written by the refused ones
    expect((await call(TABLE as Handler, f.ins.email)).body.rows[0].manualTotal).toBeNull()

    const res = await call(BULK as Handler, f.ins.email, { method: "POST", body: { submissionIds: [a, b] } })
    expect(res).toMatchObject({ status: 200, body: { scored: 2 } })
    const rows = (await call(TABLE as Handler, f.ins.email)).body.rows
    expect(rows.slice(0, 2).map((r: { manualTotal: number; state: string }) => [r.manualTotal, r.state])).toEqual([
      [3, "reviewed"],
      [3, "reviewed"],
    ])
    expect((await studentPage(ids[ann])).body.manual.given.R5).toMatchObject({ bulk: true, by: f.ins.id })
    expect(await lastLog()).toMatchObject({
      action: "lab.score",
      detail: `ให้คะแนนผู้สอนเต็มแบบกลุ่ม 2 งาน (submission ${a}, ${b})`,
    })
  })

  it("bulk takes only a Student's Counted Lab Submission (409 an older one); a Lab without a manual part → 400", async () => {
    const old = await submit(ann, CLEAN)
    await check()
    const latest = await submit(ann, PRINTF)
    await check()
    expect((await call(BULK as Handler, f.ins.email, { method: "POST", body: { submissionIds: [old] } })).status).toBe(409)
    expect((await call(BULK as Handler, f.ins.email, { method: "POST", body: { submissionIds: [latest] } })).status).toBe(200)

    await f.db.query(`UPDATE lab_versions SET pack = $1`, [
      JSON.stringify({
        ...(await f.db.query(`SELECT pack FROM lab_versions`)).rows.map((r) =>
          typeof r.pack === "string" ? JSON.parse(r.pack) : r.pack
        )[0],
        rubric: [{ id: "R1", label: "auto", max: 2, auto: { points: 2, all: ["build.ok"] } }],
      }),
    ])
    const res = await call(BULK as Handler, f.ins.email, { method: "POST", body: { submissionIds: [latest] } })
    expect(res).toMatchObject({ status: 400, body: { error: "Lab นี้ไม่มีส่วนที่ผู้สอนให้คะแนน" } })
  })

  it("a step log downloads as text; an unknown step → 404", async () => {
    const sid = await submit(ann, CLEAN)
    await check()
    const res = await (LOG as Handler)(req(f.ins.email), ctx({ sid: String(sid), log: "build" }))
    expect(res.status).toBe(200)
    expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8")
    expect(res.headers.get("x-content-type-options")).toBe("nosniff")
    expect(res.headers.get("content-disposition")).toBe(`attachment; filename*=UTF-8''submission-${sid}-build.log`)
    expect(await res.text()).toMatch(/^# step build — exit 0\n# stdout\n/)
    expect((await call(LOG as Handler, f.ins.email, { params: { sid: String(sid), log: "nope" } })).status).toBe(404)
  })

  // Before Result Release (#163 — release.test.ts covers after): "รอผู้สอนตรวจ" only.
  it("a Student's own view doesn't carry the manual points before release", async () => {
    const sid = await submit(ann, CLEAN)
    await check()
    await score(f.ins.email, sid, { scores: { R5: 2 }, comment: "ลับ" })
    const res = await call(ONE as Handler, ann, { params: { sid: String(sid) } })
    expect(res.status).toBe(200)
    const text = JSON.stringify(res.body)
    expect(text).not.toContain("ลับ")
    expect(text).not.toContain("given")
    expect(res.body.submission.manual).toEqual({ released: false })
  })
})
