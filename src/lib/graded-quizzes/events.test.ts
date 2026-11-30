import { describe, it, expect } from "vitest"
import { parseStudentEvent, tallyEvents } from "./events"

describe("parseStudentEvent — what a Student's browser may report (#139)", () => {
  it("a blocked paste into a written answer names the question", () => {
    expect(parseStudentEvent({ kind: "paste_blocked", questionId: "A1" })).toEqual({
      ok: true,
      event: { kind: "paste_blocked", detail: { questionId: "A1" } },
    })
  })

  it("leaving the page carries nothing more — the server stamps the time", () => {
    expect(parseStudentEvent({ kind: "visibility" })).toEqual({ ok: true, event: { kind: "visibility", detail: {} } })
  })

  it.each([
    ["a wrong code — only the server notes those", { kind: "wrong_code" }],
    ["an unknown kind", { kind: "copy" }],
    ["a paste with no question", { kind: "paste_blocked" }],
    ["a paste with an over-long question id", { kind: "paste_blocked", questionId: "x".repeat(101) }],
    ["not an object", "visibility"],
  ])("refuses %s", (_, body) => {
    expect(parseStudentEvent(body).ok).toBe(false)
  })
})

describe("tallyEvents", () => {
  it("counts each Student's events by kind", () => {
    const counts = tallyEvents([
      { userId: 1, kind: "visibility" },
      { userId: 1, kind: "visibility" },
      { userId: 1, kind: "paste_blocked" },
      { userId: 2, kind: "wrong_code" },
    ])
    expect(counts.get(1)).toEqual({ paste_blocked: 1, visibility: 2, wrong_code: 0 })
    expect(counts.get(2)).toEqual({ paste_blocked: 0, visibility: 0, wrong_code: 1 })
    expect(counts.get(3)).toBeUndefined()
  })
})
