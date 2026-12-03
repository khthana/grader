// The Exit Ticket report (#198): one pure builder — mcq picks by choice, the
// most common wrong trace outputs after normalising, the short answers with no
// names (a sample of 15 drawn with the RNG passed in), a projector part, a CSV.
import { describe, expect, it } from "vitest"
import { parseGradedQuizImport, type GradedQuizContent } from "./import"
import { gradeAttempt, type QuestionScore } from "./scoring"
import { quizResults } from "./results"
import type { GradedAnswers } from "./answers"
import {
  SAMPLE_SIZE,
  buildExitTicketReport,
  drawSample,
  exitProjectorQuestions,
  exitTicketCsv,
} from "./exit-report"
import exitTicket from "./fixtures/exit-ticket.json"

/** The hand-written Exit Ticket plus a trace question (E3). */
function content(): GradedQuizContent {
  const data = structuredClone(exitTicket) as unknown as { questions: unknown[] }
  data.questions.push({
    id: "E3",
    type: "trace",
    points: 1,
    topic: "ลำดับการพิมพ์",
    prompt: "ผลลัพธ์คืออะไร",
    code: '#include <iostream>\nint main() { std::cout << "a\\nb\\n"; }',
    expected: "a\nb",
  })
  const r = parseGradedQuizImport(data, { language: "cpp" })
  if (!r.ok) throw new Error(JSON.stringify(r.errors))
  return r.quiz
}

const NAMES = ["สมชาย", "สมหญิง", "สมศักดิ์", "สมใจ", "สมพร"]
const T0 = new Date("2026-12-03T09:00:00.000Z")
const NOW = new Date("2026-12-03T10:00:00.000Z")

/** Students 1..n, each with `answers[i]` submitted (undefined = not started). */
function fixture(c: GradedQuizContent, answers: (GradedAnswers | undefined)[]) {
  const roster = answers.map((_, i) => ({
    userId: i + 1,
    idCode: `6501000${i + 1}`,
    title: "นาย",
    name: NAMES[i % NAMES.length] + i,
    groupKey: "1",
  }))
  const attempts = answers.flatMap((a, i) =>
    a === undefined
      ? []
      : [
          {
            id: 100 + i,
            userId: i + 1,
            versionId: 1,
            variantMap: {},
            answers: a,
            startedAt: T0,
            deadlineAt: new Date(T0.getTime() + 7 * 60_000),
            submittedAt: new Date(T0.getTime() + 5 * 60_000),
            submitReason: "user" as const,
            gradedAt: new Date(T0.getTime() + 5 * 60_000),
          },
        ]
  )
  const scores = new Map<number, QuestionScore[]>(
    attempts.map((a) => [a.id, gradeAttempt(c, { variantMap: {}, answers: a.answers })])
  )
  const results = quizResults({ content: c, roster, attempts, scores }, NOW)
  return { roster, attempts, scores, results }
}

const choiceId = (c: GradedQuizContent, text: string) => {
  const q = c.sections[0].questions.find((x) => x.id === "E1")
  if (q?.type !== "mcq") throw new Error("E1")
  return q.choices.find((ch) => ch.text.startsWith(text))!.id
}

function build(c: GradedQuizContent, answers: (GradedAnswers | undefined)[], rng = () => 0.5) {
  const f = fixture(c, answers)
  return {
    ...f,
    report: buildExitTicketReport({
      content: c,
      results: f.results,
      attempts: f.attempts,
      scores: f.scores,
      groups: [{ key: "1", label: "กลุ่ม 1" }],
      group: null,
      rng,
    }),
  }
}

describe("the Exit Ticket report (#198)", () => {
  const c = content()
  const ub = choiceId(c, "ไม่กำหนด")
  const zero = choiceId(c, "0 เสมอ")

  it("the results table marks the short question as not scored — no score shown for it", () => {
    const { results } = build(c, [{ E1: ub, E2: "ตอบ" }])
    expect(results.questions.map((q) => [q.id, q.notScored ?? false])).toEqual([
      ["E1", false],
      ["E2", true],
      ["E3", false],
    ])
  })

  it("counts submitted out of enrolled", () => {
    const { report } = build(c, [{ E1: ub }, { E1: zero }, undefined])
    expect(report.overview).toEqual({ enrolled: 3, submitted: 2 })
  })

  it("X4: three Students who chose the same choice (shown under different letters) count as that choice, 3", () => {
    const { report } = build(c, [{ E1: ub }, { E1: ub }, { E1: ub }, { E1: zero }])
    const e1 = report.questions.find((q) => q.id === "E1")!
    expect(e1.type).toBe("mcq")
    if (e1.type !== "mcq") return
    expect(e1.choices.find((ch) => ch.correct)).toMatchObject({ count: 3, percent: 75 })
    expect(e1.choices.find((ch) => ch.text === "0 เสมอ")).toMatchObject({ count: 1, percent: 25, correct: false })
    expect(e1.choices.find((ch) => ch.text === "-1")).toMatchObject({ count: 0, percent: 0 })
  })

  it("X5: two wrong trace answers that differ only in spacing / blank lines form one group of 2", () => {
    const { report } = build(c, [{ E3: "a\nb" }, { E3: "b\na" }, { E3: "  b \n\n  a\n" }, { E3: "x" }])
    const e3 = report.questions.find((q) => q.id === "E3")!
    if (e3.type !== "trace") throw new Error("E3")
    expect(e3.fullPercent).toBe(25)
    expect(e3.wrong).toEqual([
      { text: "b\na", count: 2 },
      { text: "x", count: 1 },
    ])
  })

  it("lists at most the 5 most common wrong trace answers", () => {
    const { report } = build(c, ["1", "2", "3", "4", "5", "6", "6"].map((t) => ({ E3: t })))
    const e3 = report.questions.find((q) => q.id === "E3")!
    if (e3.type !== "trace") throw new Error("E3")
    expect(e3.wrong).toHaveLength(5)
    expect(e3.wrong[0]).toEqual({ text: "6", count: 2 })
  })

  it("a short question: every answer with no name, a sample, the file's sample answer and rubric", () => {
    const { report, roster } = build(c, [{ E2: "เพราะ UB" }, { E2: "  " }, { E2: "กันค่าขยะ" }, undefined])
    const e2 = report.questions.find((q) => q.id === "E2")!
    if (e2.type !== "short") throw new Error("E2")
    expect(e2.answers).toEqual(["กันค่าขยะ", "เพราะ UB"])
    expect(e2.sample.sort()).toEqual(["กันค่าขยะ", "เพราะ UB"])
    expect(e2.sampleAnswer).toContain("undefined behavior")
    expect(e2.rubric).toEqual([{ id: "r1", text: expect.any(String), points: 1 }])
    const json = JSON.stringify(report)
    for (const s of roster) {
      expect(json).not.toContain(s.name)
      expect(json).not.toContain(s.idCode)
    }
  })

  it("draws a sample of 15 with the RNG passed in — none repeated, drawn again differently", () => {
    const items = Array.from({ length: 40 }, (_, i) => `a${i}`)
    let seed = 1
    const rng = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
    const first = drawSample(items, SAMPLE_SIZE, rng)
    expect(first).toHaveLength(15)
    expect(new Set(first).size).toBe(15)
    expect(first.every((a) => items.includes(a))).toBe(true)
    expect(drawSample(items, SAMPLE_SIZE, rng)).not.toEqual(first)
    expect(drawSample(["x", "y"], SAMPLE_SIZE, rng).sort()).toEqual(["x", "y"])
  })

  it("the projector part is the mcq and trace questions only", () => {
    const { report } = build(c, [{ E1: ub, E2: "ลับ", E3: "a\nb" }])
    const shown = exitProjectorQuestions(report)
    expect(shown.map((q) => q.id)).toEqual(["E1", "E3"])
    expect(JSON.stringify(shown)).not.toContain("ลับ")
  })

  it("narrows to one Group", () => {
    const f = fixture(c, [{ E1: ub }, { E1: zero }])
    const results = { ...f.results, rows: f.results.rows.map((r, i) => ({ ...r, groupKey: i === 0 ? "1" : "2" })) }
    const report = buildExitTicketReport({
      content: c,
      results,
      attempts: f.attempts,
      scores: f.scores,
      groups: [],
      group: "2",
      rng: () => 0,
    })
    expect(report.overview).toEqual({ enrolled: 1, submitted: 1 })
  })

  it("CSV: student id, title + name (own columns, as every export), each answer (choice text, not its id), each scored question's result", () => {
    const f = fixture(c, [{ E1: ub, E2: 'ตอบ, "มี" จุลภาค', E3: "a\nb" }, undefined])
    const lines = exitTicketCsv(c, f.results, f.attempts).replace(/^\uFEFF/, "").trim().split("\r\n")
    expect(lines[0]).toBe("รหัส,คำนำหน้า,ชื่อ,กลุ่ม,สถานะ,E1 คำตอบ,E2 คำตอบ,E3 คำตอบ,E1 ผล,E3 ผล")
    expect(lines[1]).toBe(
      `65010001,นาย,สมชาย0,กลุ่ม 1,ส่งแล้ว,ไม่กำหนด อ่านก่อนกำหนดค่าเป็น undefined behavior,"ตอบ, ""มี"" จุลภาค","a\nb",1,1`
    )
    expect(lines[2]).toBe("65010002,นาย,สมหญิง1,กลุ่ม 1,ไม่ได้ทำ,,,,,")
  })

  it("CSV: an attempt still running exports its status, not its answers", () => {
    const f = fixture(c, [{ E1: ub }])
    const results = { ...f.results, rows: f.results.rows.map((r) => ({ ...r, status: "in-progress" as const, scores: {} })) }
    const line = exitTicketCsv(c, results, f.attempts).replace(/^\uFEFF/, "").trim().split("\r\n")[1]
    expect(line).toBe("65010001,นาย,สมชาย0,กลุ่ม 1,กำลังทำ,,,,,")
  })
})
