import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { NextRequest } from "next/server"
import { randomBytes } from "node:crypto"
import { PUT } from "./route"
import { GET as GET_PROFILE } from "../route"
import { createUser, assignRole, getStoredAiKey, setStoredAiKey, setAiModel } from "@/lib/users/repository"
import { createSessionToken } from "@/lib/auth"
import { freshDb, setTestDb, type Queryable } from "@/lib/test-support/db"
import { encryptAiKey } from "@/lib/llm/ai-key"
import { listLogs } from "@/lib/logs"

const SECRET = randomBytes(32)

function req(body: unknown, session?: string): NextRequest {
  const r = new NextRequest("http://localhost/api/profile/ai-model", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
  if (session) r.cookies.set("session", session)
  return r
}

async function signIn(db: Queryable, email: string, role: string) {
  const u = await createUser(db, { email, name: email, passwordHash: "h" })
  await assignRole(db, u.id, role)
  return { id: u.id, session: createSessionToken({ email, name: email }) }
}

describe("PUT /api/profile/ai-model — AI Model (#176)", () => {
  let db: Queryable
  let ins: { id: number; session: string }

  beforeEach(async () => {
    db = freshDb()
    setTestDb(db)
    vi.stubEnv("USER_SECRETS_KEY", SECRET.toString("base64"))
    ins = await signIn(db, "ins@kmitl.ac.th", "Instructor")
    await setStoredAiKey(db, ins.id, { cipher: encryptAiKey("sk-own-abcd", SECRET), last4: "abcd" })
  })

  afterEach(() => {
    setTestDb(null)
    vi.unstubAllEnvs()
  })

  it("picks a listed model; the profile shows it; null goes back to the default", async () => {
    const res = await PUT(req({ model: "claude-sonnet-5-5" }, ins.session))
    expect(res.status).toBe(200)
    expect((await res.json()).aiKey).toMatchObject({ model: "claude-sonnet-5-5", modelGone: false })
    expect((await getStoredAiKey(db, ins.id)).model).toBe("claude-sonnet-5-5")

    expect((await PUT(req({ model: null }, ins.session))).status).toBe(200)
    expect((await getStoredAiKey(db, ins.id)).model).toBeNull()
  })

  it.each([["claude-old-1"], [42], [undefined]])("model %j → 400, nothing changes", async (model) => {
    await setAiModel(db, ins.id, "claude-opus-5-5")
    const res = await PUT(req({ model }, ins.session))
    expect(res.status).toBe(400)
    expect((await getStoredAiKey(db, ins.id)).model).toBe("claude-opus-5-5")
  })

  it("no Personal AI Key → 409, no choice", async () => {
    await setStoredAiKey(db, ins.id, { cipher: null, last4: null })
    const res = await PUT(req({ model: "claude-opus-5-5" }, ins.session))
    expect(res.status).toBe(409)
    expect((await getStoredAiKey(db, ins.id)).model).toBeNull()
  })

  it("a TA / Student → 403", async () => {
    const ta = await signIn(db, "ta@kmitl.ac.th", "TA")
    expect((await PUT(req({ model: "claude-opus-5-5" }, ta.session))).status).toBe(403)
  })

  it("while impersonated → 403, nothing changes", async () => {
    const admin = await signIn(db, "admin@kmitl.ac.th", "Admin")
    const r = req({ model: "claude-opus-5-5" }, ins.session)
    r.cookies.set("impersonator", admin.session)
    const res = await PUT(r)
    expect(res.status).toBe(403)
    expect((await res.json()).reason).toBe("impersonating")
    expect((await getStoredAiKey(db, ins.id)).model).toBeNull()
  })

  it("logs the change by label", async () => {
    await PUT(req({ model: "claude-opus-5-5" }, ins.session))
    await PUT(req({ model: null }, ins.session))
    const { logs } = await listLogs(db, { action: "user.ai-model", page: 1, pageSize: 10 })
    expect(logs.map((l) => l.detail).sort()).toEqual(["เลือก AI Model: Opus 5.5", "ใช้ AI Model ค่าเริ่มต้น"].sort())
  })

  it("a pick no longer listed shows as gone on the profile", async () => {
    await setAiModel(db, ins.id, "claude-old-1")
    const r = new NextRequest("http://localhost/api/profile")
    r.cookies.set("session", ins.session)
    expect((await (await GET_PROFILE(r)).json()).aiKey).toMatchObject({ model: null, modelGone: true })
  })
})
