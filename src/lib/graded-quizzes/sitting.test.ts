import { describe, it, expect } from "vitest"
import {
  SAVE_GRACE_MS,
  accessCodeMatches,
  attemptStatus,
  canSaveAnswer,
  deadlineFor,
  newAccessCode,
  sittingState,
  studentSittingStatus,
  submitReasonAt,
} from "./sitting"

const T0 = new Date("2026-12-01T09:00:00Z")
const at = (ms: number) => new Date(T0.getTime() + ms)
const MIN = 60_000

describe("sittingState — half-open [opensAt, closesAt)", () => {
  it.each([
    [{ opensAt: null, closesAt: null }, T0, "not-open"],
    [{ opensAt: at(MIN), closesAt: null }, T0, "not-open"],
    [{ opensAt: T0, closesAt: at(MIN) }, T0, "open"],
    [{ opensAt: at(-MIN), closesAt: null }, T0, "open"],
    [{ opensAt: at(-MIN), closesAt: T0 }, T0, "closed"],
  ] as const)("%o at now → %s", (w, now, state) => {
    expect(sittingState(w, now)).toBe(state)
  })
})

describe("deadlineFor = min(start + limit, window close)", () => {
  it("is start + the time limit when the window closes later", () => {
    expect(deadlineFor(T0, 20, at(60 * MIN))).toEqual(at(20 * MIN))
  })
  it("is the window close when that comes first", () => {
    expect(deadlineFor(T0, 20, at(5 * MIN))).toEqual(at(5 * MIN))
  })
  it("is start + the time limit when the window has no close", () => {
    expect(deadlineFor(T0, 30, null)).toEqual(at(30 * MIN))
  })
})

describe("attemptStatus — submitted when the Student submitted or the deadline passed", () => {
  const deadlineAt = at(20 * MIN)
  it("is in progress up to the deadline", () => {
    expect(attemptStatus({ submittedAt: null, submitReason: null, deadlineAt }, deadlineAt)).toEqual({
      submitted: false,
      reason: null,
    })
  })
  it("is submitted by timeout once past the deadline, with nothing stored", () => {
    expect(attemptStatus({ submittedAt: null, submitReason: null, deadlineAt }, at(20 * MIN + 1))).toEqual({
      submitted: true,
      reason: "timeout",
    })
  })
  it("keeps the stored reason once submitted", () => {
    expect(attemptStatus({ submittedAt: at(MIN), submitReason: "user", deadlineAt }, at(MIN))).toEqual({
      submitted: true,
      reason: "user",
    })
  })
})

describe("canSaveAnswer — up to the deadline + 10 seconds of grace", () => {
  const deadlineAt = at(20 * MIN)
  const open = { submittedAt: null, submitReason: null, deadlineAt }
  it("accepts a save within the grace after the deadline", () => {
    expect(SAVE_GRACE_MS).toBe(10_000)
    expect(canSaveAnswer(open, at(20 * MIN + 10_000))).toBe(true)
  })
  it("refuses a save past the grace", () => {
    expect(canSaveAnswer(open, at(20 * MIN + 10_001))).toBe(false)
  })
  it("refuses a save once submitted", () => {
    expect(canSaveAnswer({ ...open, submittedAt: at(MIN), submitReason: "user" }, at(2 * MIN))).toBe(false)
  })
})

describe("submitReasonAt", () => {
  const a = { submittedAt: null, submitReason: null, deadlineAt: at(20 * MIN) }
  it("is the Student's own submit before the deadline", () => {
    expect(submitReasonAt(a, at(19 * MIN))).toEqual({ reason: "user", submittedAt: at(19 * MIN) })
  })
  it("is a timeout at the deadline when it comes in during the grace", () => {
    expect(submitReasonAt(a, at(20 * MIN + 5000))).toEqual({ reason: "timeout", submittedAt: at(20 * MIN) })
  })
  it("is a timeout when the browser's countdown ran out, even if it lands a moment early", () => {
    expect(submitReasonAt(a, at(20 * MIN - 300), { clockRanOut: true })).toEqual({
      reason: "timeout",
      submittedAt: at(20 * MIN - 300),
    })
  })
})

describe("studentSittingStatus", () => {
  const running = { submittedAt: null, submitReason: null, deadlineAt: at(20 * MIN) }
  it.each([
    ["not-open", null, null],
    ["open", null, "open"],
    ["closed", null, "missed"],
    ["open", running, "in-progress"],
    ["closed", { ...running, submittedAt: at(MIN), submitReason: "user" as const }, "submitted"],
  ] as const)("window %s with attempt %o → %s", (state, attempt, status) => {
    expect(studentSittingStatus(state, attempt, T0)).toBe(status)
  })
  it("is submitted once the attempt's deadline has passed", () => {
    expect(studentSittingStatus("open", running, at(21 * MIN))).toBe("submitted")
  })
})

describe("Access Code", () => {
  it("is 4 digits, zero-padded", () => {
    expect(newAccessCode(() => 42)).toBe("0042")
    expect(newAccessCode(() => 9999)).toBe("9999")
    expect(newAccessCode()).toMatch(/^\d{4}$/)
  })
  it("matches the stored code, ignoring surrounding spaces", () => {
    expect(accessCodeMatches("0042", " 0042 ")).toBe(true)
    expect(accessCodeMatches("0042", "0043")).toBe(false)
    expect(accessCodeMatches("0042", 42)).toBe(false)
    expect(accessCodeMatches(null, "0042")).toBe(false)
  })
})
