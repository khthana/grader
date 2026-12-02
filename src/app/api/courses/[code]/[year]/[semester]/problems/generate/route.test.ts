import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { NextRequest } from "next/server"
import { randomBytes } from "node:crypto"
import { courseFixture, setTestDb, sessionFor } from "@/lib/test-support/db"
import type { CourseFixture } from "@/lib/test-support/db"
import { createUser, assignRole, setStoredAiKey, setAiModel } from "@/lib/users/repository"
import { createEnrollment } from "@/lib/enrollments/repository"
import { createProblem } from "@/lib/problems/repository"
import { createCourse, updateCourse } from "@/lib/courses/repository"
import { seedWeeks } from "@/lib/weeks/repository"
import { encryptAiKey, keyLast4 } from "@/lib/llm/ai-key"
import { POST } from "./route"

// Anthropic is faked at `fetch` (#173), so the key and model each request
// sends are observable.
function anthropicReplies(plan: object, status = 200) {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: status < 300,
      status,
      json: async () => (status < 300 ? { content: [{ text: JSON.stringify(plan) }] } : plan),
    }),
  )
}
const IO_PLAN = { solution: "print(int(input())**2)", inputs: ["3", "5", "0"] }
function calls() {
  return vi.mocked(fetch).mock.calls.map(([, init]) => ({
    key: (init?.headers as Record<string, string>)["x-api-key"],
    body: JSON.parse(init?.body as string) as { model: string; messages: Array<{ content: string }> },
  }))
}

const SYSTEM_KEY = "sk-ant-system-key"
const SECRET = randomBytes(32)

describe("POST /api/courses/[code]/[year]/[semester]/problems/generate", () => {
  let f: CourseFixture
  let problemId: number

  function req(body: unknown, session?: string): NextRequest {
    const r = new NextRequest(
      `http://localhost/api/courses/${f.course.code}/${f.course.year}/${f.course.semester}/problems/generate`,
      { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }
    )
    r.cookies.set("session", session ?? sessionFor(f.ins.email))
    return r
  }

  function ctx() {
    return {
      params: Promise.resolve({
        code: f.course.code,
        year: String(f.course.year),
        semester: String(f.course.semester),
      }),
    }
  }

  beforeEach(async () => {
    f = await courseFixture()
    setTestDb(f.db)
    vi.stubEnv("ANTHROPIC_API_KEY", SYSTEM_KEY)
    vi.stubEnv("LLM_API_KEY", "")
    vi.stubEnv("LLM_MODEL", "system-model")
    vi.stubEnv("USER_SECRETS_KEY", SECRET.toString("base64"))
    anthropicReplies(IO_PLAN)

    // Seed a problem belonging to this course
    const weeks = await f.db.query<{ id: number }>(
      "SELECT id FROM weeks WHERE course_code=$1 AND course_year=$2 AND course_semester=$3 LIMIT 1",
      [f.course.code, f.course.year, f.course.semester]
    )
    const weekId = weeks.rows[0].id
    const result = await createProblem(f.db, {
      courseCode: f.course.code,
      courseYear: f.course.year,
      courseSemester: f.course.semester,
      weekId,
      title: "Square",
      description: "Print n squared",
      inputSpec: "one integer n",
      outputSpec: "n squared",
      score: 10,
      testCases: [{ input: "3", expectedOutput: "9", isHidden: false, sortOrder: 0 }],
    })
    problemId = result.id
  })

  afterEach(() => {
    setTestDb(null)
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it("instructor gets 200 with solution and inputs from LLM", async () => {
    const res = await POST(req({ problemId }), ctx())
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.solution).toBe("print(int(input())**2)")
    expect(body.inputs).toEqual(["3", "5", "0"])
    const prompt = calls()[0].body.messages[0].content
    expect(prompt).toContain("Square")
    expect(prompt).toContain("Print n squared")
  })

  it("student enrolled in course gets 403", async () => {
    const student = await createUser(f.db, { email: "stu@kmitl.ac.th", name: "Stu" })
    await assignRole(f.db, student.id, "Student")
    await createEnrollment(f.db, {
      courseCode: f.course.code,
      courseYear: f.course.year,
      courseSemester: f.course.semester,
      userId: student.id,
    })
    const res = await POST(req({ problemId }, sessionFor(student.email)), ctx())
    expect(res.status).toBe(403)
  })

  it("missing problemId and title returns 400", async () => {
    const res = await POST(req({}), ctx())
    expect(res.status).toBe(400)
  })

  it("raw fields path (create mode): returns 200 with generated result", async () => {
    anthropicReplies({ solution: "print('hi')", inputs: ["a", "b"] })
    const res = await POST(
      req({ title: "Hello", description: "Print hello", inputSpec: "", outputSpec: "" }),
      ctx()
    )
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.solution).toBe("print('hi')")
    expect(body.inputs).toEqual(["a", "b"])
    const prompt = calls()[0].body.messages[0].content
    expect(prompt).toContain("Hello")
    expect(prompt).toContain("Print hello")
  })

  it("raw fields path: empty title returns 400", async () => {
    const res = await POST(req({ title: "  ", description: "desc" }), ctx())
    expect(res.status).toBe(400)
  })

  it("non-existent problemId returns 404", async () => {
    const res = await POST(req({ problemId: 99999 }), ctx())
    expect(res.status).toBe(404)
  })

  it("problemId belonging to a different course returns 404", async () => {
    // Create a second course in the same f.db so IDs are in the same sequence
    const c2 = await createCourse(f.db, {
      code: "C02",
      year: 2567,
      semester: 1,
      nameTh: "วิชาอื่น",
      nameEn: "Other",
    })
    await seedWeeks(f.db, { code: c2.code, year: c2.year, semester: c2.semester })
    const weeks2 = await f.db.query<{ id: number }>(
      "SELECT id FROM weeks WHERE course_code=$1 AND course_year=$2 AND course_semester=$3 LIMIT 1",
      [c2.code, c2.year, c2.semester]
    )
    const weekId2 = weeks2.rows[0].id
    const p2 = await createProblem(f.db, {
      courseCode: c2.code,
      courseYear: c2.year,
      courseSemester: c2.semester,
      weekId: weekId2,
      title: "Other",
      description: "Other problem",
      inputSpec: "",
      outputSpec: "",
      score: 5,
      testCases: [{ input: "", expectedOutput: "", isHidden: false, sortOrder: 0 }],
    })
    // Request against f's course (C01) using p2's id (belongs to C02) → 404
    const res = await POST(req({ problemId: p2.id }), ctx())
    expect(res.status).toBe(404)
  })

  describe("course language gate (#86)", () => {
    beforeEach(async () => {
      await updateCourse(f.db, f.course, { nameTh: "ก", nameEn: "A", program: null, language: "c" })
    })

    it("a C course can't generate in create mode (400, LLM never called)", async () => {
      const res = await POST(req({ title: "Sum", description: "add" }), ctx())
      expect(res.status).toBe(400)
      expect(fetch).not.toHaveBeenCalled()
    })

    it("a C course can't generate in edit mode either", async () => {
      const res = await POST(req({ problemId }), ctx())
      expect(res.status).toBe(400)
      expect(fetch).not.toHaveBeenCalled()
    })
  })

  it("edit mode: an omitted problemType uses the stored one; a sent one overrides it", async () => {
    await POST(req({ problemId }), ctx())
    expect(calls()[0].body.messages[0].content).not.toContain("unit_test_code")
    anthropicReplies({ solution: "", unit_test_code: "assert 1" })
    await POST(req({ problemId, problemType: "unit" }), ctx())
    expect(calls()[0].body.messages[0].content).toContain("unit_test_code")
  })

  it("a malformed problemType is 400, never silently io", async () => {
    const res = await POST(req({ problemId, problemType: "garbage" }), ctx())
    expect(res.status).toBe(400)
    expect(fetch).not.toHaveBeenCalled()
  })

  describe("which key (#173)", () => {
    const PERSONAL = "sk-ant-instructor-own-9876"

    async function givePersonalKey(userId: number, key = PERSONAL, secret = SECRET) {
      await setStoredAiKey(f.db, userId, { cipher: encryptAiKey(key, secret), last4: keyLast4(key) })
    }

    it("no Personal AI Key → the System AI Key, with the system model", async () => {
      expect((await POST(req({ problemId }), ctx())).status).toBe(200)
      expect(calls()).toEqual([expect.objectContaining({ key: SYSTEM_KEY })])
      expect(calls()[0].body.model).toBe("system-model")
    })

    it("a Personal AI Key is used instead of the System AI Key", async () => {
      await givePersonalKey(f.ins.id)
      expect((await POST(req({ problemId }), ctx())).status).toBe(200)
      expect(calls().map((c) => c.key)).toEqual([PERSONAL])
    })

    it("the AI Model picked runs on the Personal AI Key (#176)", async () => {
      await givePersonalKey(f.ins.id)
      await setAiModel(f.db, f.ins.id, "claude-opus-5-5")
      expect((await POST(req({ problemId }), ctx())).status).toBe(200)
      expect(calls()[0].body.model).toBe("claude-opus-5-5")
    })

    it("a pick no longer listed → the system default (#176)", async () => {
      await givePersonalKey(f.ins.id)
      await setAiModel(f.db, f.ins.id, "claude-old-1")
      await POST(req({ problemId }), ctx())
      expect(calls()[0].body.model).toBe("system-model")
    })

    it("the System AI Key always uses the system default, whatever was picked (#176)", async () => {
      await givePersonalKey(f.ins.id, PERSONAL, randomBytes(32))
      await setAiModel(f.db, f.ins.id, "claude-opus-5-5")
      await POST(req({ problemId }), ctx())
      expect(calls()[0]).toMatchObject({ key: SYSTEM_KEY, body: { model: "system-model" } })
    })

    it("a co-teacher without one uses the System AI Key, never the other teacher's", async () => {
      await givePersonalKey(f.ins.id)
      const co = await createUser(f.db, { email: "co@kmitl.ac.th", name: "Co" })
      await assignRole(f.db, co.id, "Instructor")
      await f.db.query(
        "INSERT INTO course_instructors (course_code, course_year, course_semester, user_id) VALUES ($1, $2, $3, $4)",
        [f.course.code, f.course.year, f.course.semester, co.id],
      )
      expect((await POST(req({ problemId }, sessionFor(co.email)), ctx())).status).toBe(200)
      expect(calls().map((c) => c.key)).toEqual([SYSTEM_KEY])
    })

    it.each([
      [401, "Anthropic ไม่รับ key นี้"],
      [400, "เครดิตหมด"],
      [429, "ใช้งานเกินโควตา"],
    ])("Anthropic refusing the Personal AI Key (%i) → an error naming it, no System AI Key retry", async (status, reason) => {
      await givePersonalKey(f.ins.id)
      anthropicReplies(
        { error: { message: status === 400 ? "Your credit balance is too low" : "nope" } },
        status,
      )
      const res = await POST(req({ problemId }), ctx())
      expect(res.status).toBe(502)
      const body = await res.json()
      expect(body.reason).toBe("personal-key")
      expect(body.error).toContain("key ส่วนตัวของคุณใช้ไม่ได้")
      expect(body.error).toContain(reason)
      expect(calls().map((c) => c.key)).toEqual([PERSONAL])
    })

    it("an Anthropic outage (529) isn't blamed on the Personal AI Key, nor retried on the System AI Key", async () => {
      await givePersonalKey(f.ins.id)
      anthropicReplies({ error: { message: "Overloaded" } }, 529)
      await expect(POST(req({ problemId }), ctx())).rejects.toThrow(/529/)
      expect(calls().map((c) => c.key)).toEqual([PERSONAL])
    })

    it("a Personal AI Key that no longer decrypts → the System AI Key", async () => {
      await givePersonalKey(f.ins.id, PERSONAL, randomBytes(32))
      expect((await POST(req({ problemId }), ctx())).status).toBe(200)
      expect(calls().map((c) => c.key)).toEqual([SYSTEM_KEY])
    })

    it("USER_SECRETS_KEY unset → the System AI Key", async () => {
      await givePersonalKey(f.ins.id)
      vi.stubEnv("USER_SECRETS_KEY", "")
      expect((await POST(req({ problemId }), ctx())).status).toBe(200)
      expect(calls().map((c) => c.key)).toEqual([SYSTEM_KEY])
    })

    it("a Personal AI Key works without any System AI Key", async () => {
      vi.stubEnv("ANTHROPIC_API_KEY", "")
      await givePersonalKey(f.ins.id)
      expect((await POST(req({ problemId }), ctx())).status).toBe(200)
      expect(calls().map((c) => c.key)).toEqual([PERSONAL])
    })

    describe("while an Admin impersonates the key's owner (#174)", () => {
      function impersonated(body: unknown): NextRequest {
        const r = req(body)
        r.cookies.set("impersonator", sessionFor("admin@kmitl.ac.th"))
        return r
      }

      it("their Personal AI Key is never sent — the System AI Key is", async () => {
        await givePersonalKey(f.ins.id)
        expect((await POST(impersonated({ problemId }), ctx())).status).toBe(200)
        expect(calls().map((c) => c.key)).toEqual([SYSTEM_KEY])
      })

      it("without a System AI Key → 503, nothing sent", async () => {
        vi.stubEnv("ANTHROPIC_API_KEY", "")
        await givePersonalKey(f.ins.id)
        expect((await POST(impersonated({ problemId }), ctx())).status).toBe(503)
        expect(fetch).not.toHaveBeenCalled()
      })
    })

    it("no key at all → 503, Anthropic never asked", async () => {
      vi.stubEnv("ANTHROPIC_API_KEY", "")
      const res = await POST(req({ problemId }), ctx())
      expect(res.status).toBe(503)
      expect((await res.json()).error).toMatch(/not configured/i)
      expect(fetch).not.toHaveBeenCalled()
    })
  })
})
