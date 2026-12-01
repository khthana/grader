import { describe, it, expect } from "vitest"
import { parseShortReview, rubricSum, type ShortQuestion } from "./rubric"

const q: ShortQuestion = {
  id: "C3",
  type: "short",
  topic: "",
  prompt: "ทำไม",
  points: 1,
  code: null,
  feedback: "",
  maxChars: 600,
  sample: "เพราะ…",
  rubric: [
    { id: "r1", text: "ASan ไม่ติดตามค่า", points: 0.5 },
    { id: "r2", text: "Valgrind / MSan", points: 0.25 },
    { id: "r3", text: "ใส่ค่าเริ่มต้น", points: 0.25 },
  ],
}

describe("rubricSum", () => {
  it("adds the ticked items' points", () => {
    expect(rubricSum(q, [])).toBe(0)
    expect(rubricSum(q, ["r1", "r3"])).toBe(0.75)
    expect(rubricSum(q, ["r1", "r2", "r3"])).toBe(1)
  })
})

describe("parseShortReview", () => {
  it("scores the ticked rubric's sum, in rubric order", () => {
    expect(parseShortReview(q, { rubricIds: ["r3", "r1"], comment: "  ดี  " })).toEqual({
      ok: true,
      review: { rubricIds: ["r1", "r3"], points: 0.75, reason: "", comment: "ดี" },
    })
  })

  it("nothing ticked is 0", () => {
    expect(parseShortReview(q, { rubricIds: [] })).toMatchObject({ ok: true, review: { points: 0 } })
  })

  it("points equal to the sum need no reason, and a reason sent then is dropped", () => {
    expect(parseShortReview(q, { rubricIds: ["r1"], points: 0.5, reason: "x" })).toMatchObject({
      ok: true,
      review: { points: 0.5, reason: "" },
    })
  })

  it("points other than the sum need a reason", () => {
    expect(parseShortReview(q, { rubricIds: ["r1"], points: 0.75 })).toEqual({
      ok: false,
      errors: { reason: "ใส่เหตุผลเมื่อคะแนนไม่เท่ากับผลรวม rubric (0.5)" },
    })
    expect(parseShortReview(q, { rubricIds: ["r1"], points: 0.75, reason: "  " })).toMatchObject({ ok: false })
    expect(parseShortReview(q, { rubricIds: ["r1"], points: 0.75, reason: " อธิบายถูกแต่คนละแบบ " })).toEqual({
      ok: true,
      review: { rubricIds: ["r1"], points: 0.75, reason: "อธิบายถูกแต่คนละแบบ", comment: "" },
    })
  })

  it("points stay within 0 … the question's points, to 2 decimals", () => {
    for (const points of [-0.5, 1.5, 0.125, Number.NaN, "1"]) {
      const r = parseShortReview(q, { rubricIds: [], points, reason: "x" })
      expect(r.ok).toBe(false)
      if (!r.ok) expect(r.errors.points).toBeDefined()
    }
  })

  it("refuses an unknown or repeated rubric id, or a body of the wrong shape", () => {
    expect(parseShortReview(q, { rubricIds: ["r9"] })).toMatchObject({ ok: false, errors: { rubricIds: expect.any(String) } })
    expect(parseShortReview(q, { rubricIds: ["r1", "r1"] })).toMatchObject({ ok: false })
    expect(parseShortReview(q, { rubricIds: "r1" })).toMatchObject({ ok: false })
    expect(parseShortReview(q, null)).toMatchObject({ ok: false })
    expect(parseShortReview(q, { rubricIds: [], comment: 5 })).toMatchObject({ ok: false, errors: { comment: expect.any(String) } })
    expect(parseShortReview(q, { rubricIds: [], comment: "x".repeat(2001) })).toMatchObject({ ok: false })
  })
})
