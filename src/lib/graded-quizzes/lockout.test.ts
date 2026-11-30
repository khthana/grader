import { describe, it, expect } from "vitest"
import { MAX_WRONG_CODES, codeTries } from "./lockout"

describe("codeTries — Access Code lockout (#137)", () => {
  it("allows five tries in a window", () => {
    expect(MAX_WRONG_CODES).toBe(5)
    expect(codeTries(null, "4821")).toEqual({ wrongCount: 0, triesLeft: 5, locked: false })
  })

  it("counts the wrong codes typed against the window's current code", () => {
    expect(codeTries({ accessCode: "4821", wrongCount: 3 }, "4821")).toEqual({ wrongCount: 3, triesLeft: 2, locked: false })
  })

  it("locks at the fifth wrong code", () => {
    expect(codeTries({ accessCode: "4821", wrongCount: 5 }, "4821")).toEqual({ wrongCount: 5, triesLeft: 0, locked: true })
  })

  it("starts again when the window opens again — a new code means a new count", () => {
    expect(codeTries({ accessCode: "4821", wrongCount: 5 }, "1934")).toEqual({ wrongCount: 0, triesLeft: 5, locked: false })
  })

  it("counts nothing while the window has no code", () => {
    expect(codeTries({ accessCode: "4821", wrongCount: 5 }, null)).toEqual({ wrongCount: 0, triesLeft: 5, locked: false })
  })
})
