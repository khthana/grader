import { describe, it, expect } from "vitest"
import { isBannerEmpty, reverifyBanner, scheduleOf, toVerify, type ReverifyCandidate } from "./reverify"
import type { VerifierToolchain } from "./verifier"

const V: VerifierToolchain = { compiler: "g++ 13.3.0", valgrind: "valgrind-3.22.0", imageDigest: "a" }
const NEW_COMPILER: VerifierToolchain = { ...V, compiler: "g++ 14.2.0" }

const quiz = (id: number, patch: Partial<ReverifyCandidate> = {}): ReverifyCandidate => ({
  id,
  title: `Q${id}`,
  verifyStatus: "passed",
  toolchain: V,
  everScheduled: false,
  nextOpening: null,
  ...patch,
})

describe("reverifyBanner (#180)", () => {
  it("counts passed Versions whose compiler or Valgrind differs from the last seen — not another image", () => {
    const b = reverifyBanner(
      [quiz(1), quiz(2, { toolchain: { ...V, imageDigest: "b" } }), quiz(3, { verifyStatus: "not-needed", toolchain: null })],
      NEW_COMPILER
    )
    expect(b.changed.map((q) => q.id)).toEqual([1, 2])
    expect(reverifyBanner([quiz(1, { toolchain: { ...V, imageDigest: "b" } })], V).changed).toEqual([])
  })

  it("nothing seen yet → nothing to say", () => {
    expect(isBannerEmpty(reverifyBanner([quiz(1)], null))).toBe(true)
  })

  it("scheduled quizzes come first by date, then the rest by title", () => {
    const b = reverifyBanner(
      [
        quiz(1, { title: "ข" }),
        quiz(2, { title: "ก" }),
        quiz(3, { nextOpening: "2026-12-10T02:00:00.000Z" }),
        quiz(4, { nextOpening: "2026-12-05T02:00:00.000Z" }),
      ],
      NEW_COMPILER
    )
    expect(b.changed.map((q) => q.id)).toEqual([4, 3, 2, 1])
    expect(b.changed[0].scheduledAt).toBe("2026-12-05T02:00:00.000Z")
  })

  it("counts a failed Version only when its quiz ever had a Sitting scheduled", () => {
    const b = reverifyBanner(
      [quiz(1, { verifyStatus: "failed", everScheduled: true }), quiz(2, { verifyStatus: "failed" })],
      V
    )
    expect(b.failed.map((q) => q.id)).toEqual([1])
    expect(b.changed).toEqual([])
  })
})

describe("pending Versions and what verify ทั้งหมด takes (#180)", () => {
  it("a pending Version of a quiz that had a Sitting stays on the banner and is verified again", () => {
    const b = reverifyBanner(
      [
        quiz(1, { verifyStatus: "pending", everScheduled: true }),
        quiz(2, { verifyStatus: "pending" }), // a draft imported with the Verifier down
        quiz(3),
      ],
      NEW_COMPILER
    )
    expect(b.pending.map((q) => q.id)).toEqual([1])
    expect(toVerify(b).map((q) => q.id)).toEqual([3, 1])
  })
})

describe("scheduleOf — a quiz's Sitting Windows and Make-ups", () => {
  const now = new Date("2026-12-02T00:00:00.000Z")
  it("ever scheduled = any opening set; next = the earliest not yet over", () => {
    expect(scheduleOf([], now)).toEqual({ everScheduled: false, nextOpening: null })
    expect(scheduleOf([{ opensAt: null, closesAt: null }], now)).toEqual({ everScheduled: false, nextOpening: null })
    expect(
      scheduleOf(
        [
          { opensAt: "2026-11-01T00:00:00.000Z", closesAt: "2026-11-01T01:00:00.000Z" },
          { opensAt: "2026-12-09T00:00:00.000Z", closesAt: null },
          { opensAt: "2026-12-05T00:00:00.000Z", closesAt: "2026-12-05T01:00:00.000Z" },
        ],
        now
      )
    ).toEqual({ everScheduled: true, nextOpening: "2026-12-05T00:00:00.000Z" })
  })
})
