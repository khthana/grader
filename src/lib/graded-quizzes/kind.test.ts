import { describe, expect, it } from "vitest"
import { DEFAULT_GRADED_QUIZ_KIND, GRADED_QUIZ_KINDS, isGradedQuizKind, kindRules, parseKind } from "./kind"

describe("kindRules — how a Graded Quiz kind differs (#193)", () => {
  it("a Quiz is graded and runs as an exam", () => {
    expect(kindRules("quiz")).toEqual({
      label: "Quiz",
      listHeading: "Quiz (มีคะแนน · จับเวลา)",
      countsTowardGrade: true,
      scoresShortAnswers: true,
      makeUps: true,
      antiCheat: true,
      toolchainChangeRefuses: true,
      defaultWindowMin: null,
      extendWindowMin: null,
      homeCard: false,
      classReport: false,
      milestone: false,
    })
  })

  it("an Exit Ticket is ungraded, has no Make-up or anti-cheat, warns on a changed toolchain, opens for 10 minutes and extends by 10", () => {
    expect(kindRules("exit")).toEqual({
      label: "Exit Ticket",
      listHeading: "Exit Ticket (ไม่คิดคะแนน · ท้ายคาบ)",
      countsTowardGrade: false,
      scoresShortAnswers: false,
      makeUps: false,
      antiCheat: false,
      toolchainChangeRefuses: false,
      defaultWindowMin: 10,
      extendWindowMin: 10,
      homeCard: true,
      classReport: true,
      milestone: false,
    })
  })

  it("knows exactly the three kinds", () => {
    expect(GRADED_QUIZ_KINDS).toEqual(["quiz", "exit", "check"])
    expect(isGradedQuizKind("check")).toBe(true)
    expect(isGradedQuizKind("exit")).toBe(true)
    expect(isGradedQuizKind("pretest")).toBe(false)
    expect(isGradedQuizKind(undefined)).toBe(false)
    expect(DEFAULT_GRADED_QUIZ_KIND).toBe("quiz")
    expect([parseKind("exit"), parseKind("survey"), parseKind(undefined)]).toEqual(["exit", "quiz", "quiz"])
  })
})
