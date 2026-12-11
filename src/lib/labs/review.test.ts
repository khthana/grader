import { describe, it, expect } from "vitest"
import { matchesReviewFilter, REVIEW_FILTERS, type ReviewRow } from "./review"

const row = (over: Partial<ReviewRow>): ReviewRow => ({
  userId: 1,
  idCode: "65010001",
  title: null,
  name: "ann",
  groupKey: "1",
  submissionId: 1,
  submittedAt: "2026-12-01T00:00:00.000Z",
  isLate: false,
  status: "checked",
  autoTotal: 5,
  hintCount: 0,
  buildFailed: false,
  manualTotal: null,
  penalties: [],
  state: "pending",
  extended: false,
  deduction: null,
  milestoneTotal: null,
  ...over,
})

describe("matchesReviewFilter (#162)", () => {
  const notSubmitted = row({ submissionId: null, status: null, hintCount: null, buildFailed: null, state: "not-submitted" })
  const queued = row({ status: "queued", hintCount: null, buildFailed: null })
  const hinted = row({ hintCount: 2 })
  const broken = row({ buildFailed: true, hintCount: 1 })
  const reviewed = row({ state: "reviewed", manualTotal: 3 })
  const all = { notSubmitted, queued, hinted, broken, reviewed }
  const shown = (filter: Parameters<typeof matchesReviewFilter>[1]) =>
    Object.entries(all)
      .filter(([, r]) => matchesReviewFilter(r, filter))
      .map(([k]) => k)

  it("every filter the table offers", () => {
    expect(REVIEW_FILTERS.map((f) => f.value)).toEqual(["all", "hints", "no-hints", "build-failed", "pending"])
    expect(shown("all")).toEqual(Object.keys(all))
  })
  it("มี hint / ไม่มี hint only count checked submissions", () => {
    expect(shown("hints")).toEqual(["hinted", "broken"])
    expect(shown("no-hints")).toEqual(["reviewed"])
  })
  it("build ไม่ผ่าน and ยังไม่ตรวจ", () => {
    expect(shown("build-failed")).toEqual(["broken"])
    expect(shown("pending")).toEqual(["queued", "hinted", "broken"])
  })
})
