import { describe, it, expect } from "vitest"
import { POST } from "./route"

describe("POST /api/auth/logout", () => {
  it("clears the session cookie", async () => {
    const res = await POST()
    expect(res.status).toBe(200)
    const cookie = res.cookies.get("session")
    // cleared = empty value and immediate expiry
    expect(cookie?.value).toBe("")
    expect(cookie?.maxAge).toBe(0)
  })

  it("clears a saved impersonator session too, so the next person can't exit into it", async () => {
    const res = await POST()
    const cookie = res.cookies.get("impersonator")
    expect(cookie?.value).toBe("")
    expect(cookie?.maxAge).toBe(0)
  })
})
