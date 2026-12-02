import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { NextRequest } from "next/server"
import { randomBytes } from "node:crypto"
import { PUT, DELETE } from "./route"
import { GET as GET_PROFILE } from "../route"
import { createUser, assignRole, getStoredAiKey, setAiModel } from "@/lib/users/repository"
import { createSessionToken } from "@/lib/auth"
import { freshDb, setTestDb, type Queryable } from "@/lib/test-support/db"
import { listLogs } from "@/lib/logs"

const KEY = "sk-ant-api03-my-own-key-wxyz"
const SECRET = randomBytes(32).toString("base64")

function req(method: "PUT" | "DELETE", body: unknown, session?: string): NextRequest {
  const r = new NextRequest("http://localhost/api/profile/ai-key", {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (session) r.cookies.set("session", session)
  return r
}

function profileReq(session: string): NextRequest {
  const r = new NextRequest("http://localhost/api/profile")
  r.cookies.set("session", session)
  return r
}

// Anthropic's GET /v1/models answering with `status` (or not at all).
function anthropicAnswers(status: number | "down") {
  vi.stubGlobal(
    "fetch",
    status === "down"
      ? vi.fn().mockRejectedValue(new TypeError("fetch failed"))
      : vi.fn().mockResolvedValue({ ok: status < 300, status, json: async () => ({}) }),
  )
}

async function signIn(db: Queryable, email: string, role: string): Promise<{ id: number; session: string }> {
  const u = await createUser(db, { email, name: email, passwordHash: "h" })
  await assignRole(db, u.id, role)
  return { id: u.id, session: createSessionToken({ email, name: email }) }
}

describe("/api/profile/ai-key — Personal AI Key (#173)", () => {
  let db: Queryable
  let ins: { id: number; session: string }

  beforeEach(async () => {
    db = freshDb()
    setTestDb(db)
    vi.stubEnv("USER_SECRETS_KEY", SECRET)
    ins = await signIn(db, "ins@kmitl.ac.th", "Instructor")
  })

  afterEach(() => {
    setTestDb(null)
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it("401 without a session", async () => {
    expect((await PUT(req("PUT", { apiKey: KEY }))).status).toBe(401)
    expect((await DELETE(req("DELETE", undefined))).status).toBe(401)
  })

  it.each(["TA", "Student"])("a %s can't keep one (403)", async (role) => {
    const other = await signIn(db, `${role}@kmitl.ac.th`, role)
    anthropicAnswers(200)
    expect((await PUT(req("PUT", { apiKey: KEY }, other.session))).status).toBe(403)
    expect((await DELETE(req("DELETE", undefined, other.session))).status).toBe(403)
    expect((await getStoredAiKey(db, other.id)).cipher).toBeNull()
  })

  it("an Admin can", async () => {
    const admin = await signIn(db, "admin@kmitl.ac.th", "Admin")
    anthropicAnswers(200)
    expect((await PUT(req("PUT", { apiKey: KEY }, admin.session))).status).toBe(200)
  })

  it("checks the key with Anthropic, stores it encrypted, and answers with only the last four", async () => {
    anthropicAnswers(200)
    const res = await PUT(req("PUT", { apiKey: `  ${KEY}  ` }, ins.session))
    expect(res.status).toBe(200)
    const text = await res.text()
    expect(text).not.toContain(KEY)
    expect(JSON.parse(text)).toEqual({
      verified: true,
      aiKey: { enabled: true, hasKey: true, last4: "wxyz", unreadable: false, model: null, modelGone: false },
    })
    const [, init] = vi.mocked(fetch).mock.calls[0]
    expect((init?.headers as Record<string, string>)["x-api-key"]).toBe(KEY)

    const stored = await getStoredAiKey(db, ins.id)
    expect(stored.last4).toBe("wxyz")
    expect(stored.cipher).toBeTruthy()
    expect(stored.cipher).not.toContain(KEY)
  })

  it("a key Anthropic refuses (401) is not saved", async () => {
    anthropicAnswers(401)
    const res = await PUT(req("PUT", { apiKey: KEY }, ins.session))
    expect(res.status).toBe(400)
    expect((await res.json()).errors.apiKey).toBe("Anthropic ไม่รับ key นี้ — ตรวจว่าคัดลอกมาครบ")
    expect((await getStoredAiKey(db, ins.id)).cipher).toBeNull()
  })

  it.each([500, "down"] as const)("Anthropic unreachable (%s) → saved, not verified", async (status) => {
    anthropicAnswers(status)
    const res = await PUT(req("PUT", { apiKey: KEY }, ins.session))
    expect(res.status).toBe(200)
    expect((await res.json()).verified).toBe(false)
    expect((await getStoredAiKey(db, ins.id)).last4).toBe("wxyz")
  })

  it.each([
    ["missing", {}],
    ["not a string", { apiKey: 42 }],
    ["blank", { apiKey: "   " }],
    ["with spaces inside", { apiKey: "sk-ant abc" }],
    ["too long", { apiKey: "k".repeat(301) }],
  ])("a %s key → 400, Anthropic never asked", async (_name, body) => {
    anthropicAnswers(200)
    const res = await PUT(req("PUT", body, ins.session))
    expect(res.status).toBe(400)
    expect((await res.json()).errors.apiKey).toBeTruthy()
    expect(fetch).not.toHaveBeenCalled()
  })

  it("replacing keeps only the new one; removing clears it", async () => {
    anthropicAnswers(200)
    await PUT(req("PUT", { apiKey: KEY }, ins.session))
    await PUT(req("PUT", { apiKey: "sk-ant-second-1234" }, ins.session))
    expect((await getStoredAiKey(db, ins.id)).last4).toBe("1234")

    const res = await DELETE(req("DELETE", undefined, ins.session))
    expect(res.status).toBe(200)
    expect((await res.json()).aiKey).toEqual({ enabled: true, hasKey: false, last4: null, unreadable: false, model: null, modelGone: false })
    expect(await getStoredAiKey(db, ins.id)).toEqual({ cipher: null, last4: null, model: null })
  })

  it("a new key keeps the AI Model picked; removing the key drops it (#176)", async () => {
    anthropicAnswers(200)
    await PUT(req("PUT", { apiKey: KEY }, ins.session))
    await setAiModel(db, ins.id, "claude-opus-5-5")
    await PUT(req("PUT", { apiKey: "sk-ant-second-1234" }, ins.session))
    expect((await getStoredAiKey(db, ins.id)).model).toBe("claude-opus-5-5")
    await DELETE(req("DELETE", undefined, ins.session))
    expect((await getStoredAiKey(db, ins.id)).model).toBeNull()
  })

  it("logs set and remove with the last four — never the key", async () => {
    anthropicAnswers(200)
    await PUT(req("PUT", { apiKey: KEY }, ins.session))
    await DELETE(req("DELETE", undefined, ins.session))
    const { logs } = await listLogs(db, { action: "user.ai-key", page: 1, pageSize: 10 })
    expect(logs.map((l) => l.detail).sort()).toEqual(["ตั้ง key ส่วนตัว …wxyz", "ลบ key ส่วนตัว"].sort())
    expect(JSON.stringify(logs)).not.toContain(KEY)
  })

  it.each([
    ["unset", undefined],
    ["malformed", "short"],
  ])("USER_SECRETS_KEY %s → the feature is off: writes refused (409), the profile says so", async (_name, value) => {
    vi.stubEnv("USER_SECRETS_KEY", value as string)
    anthropicAnswers(200)
    const res = await PUT(req("PUT", { apiKey: KEY }, ins.session))
    expect(res.status).toBe(409)
    expect((await res.json()).reason).toBe("disabled")
    expect(fetch).not.toHaveBeenCalled()
    expect((await DELETE(req("DELETE", undefined, ins.session))).status).toBe(409)

    const profile = await (await GET_PROFILE(profileReq(ins.session))).json()
    expect(profile.aiKey).toEqual({ enabled: false, hasKey: false, last4: null, unreadable: false, model: null, modelGone: false })
  })

  it("after USER_SECRETS_KEY changes the stored key reads as unreadable; saving a new one fixes it", async () => {
    anthropicAnswers(200)
    await PUT(req("PUT", { apiKey: KEY }, ins.session))
    vi.stubEnv("USER_SECRETS_KEY", randomBytes(32).toString("base64"))

    const profile = await (await GET_PROFILE(profileReq(ins.session))).json()
    expect(profile.aiKey).toEqual({ enabled: true, hasKey: false, last4: null, unreadable: true, model: null, modelGone: false })

    await PUT(req("PUT", { apiKey: KEY }, ins.session))
    const again = await (await GET_PROFILE(profileReq(ins.session))).json()
    expect(again.aiKey).toEqual({ enabled: true, hasKey: true, last4: "wxyz", unreadable: false, model: null, modelGone: false })
  })

  it("while impersonated: set and remove → 403, nothing changes, nothing logged (#174)", async () => {
    anthropicAnswers(200)
    await PUT(req("PUT", { apiKey: KEY }, ins.session))
    const admin = await signIn(db, "admin@kmitl.ac.th", "Admin")
    const asIns = (r: NextRequest) => {
      r.cookies.set("impersonator", admin.session)
      return r
    }

    const put = await PUT(asIns(req("PUT", { apiKey: "sk-ant-admin-typed-0000" }, ins.session)))
    expect(put.status).toBe(403)
    expect((await put.json()).reason).toBe("impersonating")
    expect((await DELETE(asIns(req("DELETE", undefined, ins.session)))).status).toBe(403)
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1)
    expect((await getStoredAiKey(db, ins.id)).last4).toBe("wxyz")
    const { logs } = await listLogs(db, { action: "user.ai-key", page: 1, pageSize: 10 })
    expect(logs).toHaveLength(1)
  })

  it("an impersonator cookie that doesn't verify changes nothing — the owner may still edit", async () => {
    anthropicAnswers(200)
    const r = req("PUT", { apiKey: KEY }, ins.session)
    r.cookies.set("impersonator", "forged.token")
    expect((await PUT(r)).status).toBe(200)
  })

  it("GET /api/profile gives a TA / Student no aiKey, and never the key to anyone", async () => {
    anthropicAnswers(200)
    await PUT(req("PUT", { apiKey: KEY }, ins.session))
    const text = await (await GET_PROFILE(profileReq(ins.session))).text()
    expect(text).not.toContain(KEY)
    expect(JSON.parse(text).aiKey.hasKey).toBe(true)

    const stu = await signIn(db, "stu@kmitl.ac.th", "Student")
    expect((await (await GET_PROFILE(profileReq(stu.session))).json()).aiKey).toBeNull()
  })
})
