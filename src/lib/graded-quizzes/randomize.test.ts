import { describe, it, expect } from "vitest"
import { parseGradedQuizImport, type GradedQuizContent } from "./import"
import { drawAttempt, fileOrderDraw, variantUse } from "./randomize"
import w03 from "./fixtures/w03-quiz.json"

function content(shuffle?: { sections: boolean; questions: boolean; choices: boolean }): GradedQuizContent {
  const parsed = parseGradedQuizImport(shuffle ? { ...w03, shuffle } : w03, { language: "cpp" })
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors))
  return parsed.quiz
}

/** A deterministic RNG: hands out `values` in turn, round and round. */
const seq = (...values: number[]) => {
  let i = 0
  return () => values[i++ % values.length]
}

describe("drawAttempt — what one attempt is given at its start (#138)", () => {
  it("draws one Variant per trace question with the RNG", () => {
    expect(drawAttempt(content(), seq(0)).variantMap).toEqual({ A1: "v1" })
    expect(drawAttempt(content(), seq(0.99)).variantMap).toEqual({ A1: "v2" })
  })

  it("shuffles each mcq's choices when shuffle.choices is on (the default) — as stable choice ids", () => {
    const draw = drawAttempt(content(), seq(0))
    // Fisher–Yates with 0 every time: [A,B,C,D] → [B,C,D,A]
    expect(draw.choiceOrder).toEqual({ B1a: ["B", "C", "D", "A"], B2: ["B", "C", "D", "A"] })
  })

  it("keeps file order of choices when shuffle.choices is off", () => {
    const draw = drawAttempt(content({ sections: false, questions: false, choices: false }), seq(0))
    expect(draw.choiceOrder).toEqual({})
  })

  it("shuffles questions only inside each section when shuffle.questions is on — never the sections", () => {
    const draw = drawAttempt(content({ sections: true, questions: true, choices: false }), seq(0))
    expect(draw.questionOrder).toEqual({ B: ["B1b", "B2", "B1a"] })
  })

  it("keeps file order of questions when shuffle.questions is off (the default)", () => {
    expect(drawAttempt(content(), seq(0)).questionOrder).toEqual({})
  })

  it("draws every order with Math.random by default — always a permutation of the ids", () => {
    const draw = drawAttempt(content({ sections: false, questions: true, choices: true }))
    expect([...draw.choiceOrder.B1a].sort()).toEqual(["A", "B", "C", "D"])
    expect([...draw.questionOrder.B].sort()).toEqual(["B1a", "B1b", "B2"])
    expect(["v1", "v2"]).toContain(draw.variantMap.A1)
  })
})

describe("fileOrderDraw", () => {
  it("is every trace on its first Variant, nothing shuffled", () => {
    expect(fileOrderDraw(content())).toEqual({ variantMap: { A1: "v1" }, choiceOrder: {}, questionOrder: {} })
  })
})

describe("Make-up draws the Variant fewest counted attempts used (#143)", () => {
  it("counts each trace question's Variants over the counted attempts — unused ones as 0", () => {
    expect(variantUse(content(), [{ A1: "v1" }, { A1: "v1" }, { A1: "v2" }])).toEqual({ A1: { v1: 2, v2: 1 } })
    expect(variantUse(content(), [])).toEqual({ A1: { v1: 0, v2: 0 } })
    // A Variant the Version no longer has isn't counted.
    expect(variantUse(content(), [{ A1: "gone" }])).toEqual({ A1: { v1: 0, v2: 0 } })
  })

  it("picks the least-used Variant whatever the RNG says", () => {
    const use = { A1: { v1: 2, v2: 1 } }
    expect(drawAttempt(content(), seq(0), { variantUse: use }).variantMap).toEqual({ A1: "v2" })
    expect(drawAttempt(content(), seq(0.99), { variantUse: use }).variantMap).toEqual({ A1: "v2" })
  })

  it("breaks a tie at random among the least used", () => {
    const use = { A1: { v1: 1, v2: 1 } }
    expect(drawAttempt(content(), seq(0), { variantUse: use }).variantMap).toEqual({ A1: "v1" })
    expect(drawAttempt(content(), seq(0.99), { variantUse: use }).variantMap).toEqual({ A1: "v2" })
  })
})
