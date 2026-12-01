import { describe, it, expect } from "vitest"
import w03 from "./fixtures/w03-quiz.json"
import type { GradedAnswers } from "./answers"
import { parseGradedQuizImport, type GradedQuizContent } from "./import"
import type { LiveRosterEntry } from "./live"
import { buildGradedQuizReport, gradedQuizReportSheets, TOP_WRONG } from "./report"
import { quizResults } from "./results"
import { gradeAttempt, type QuestionScore } from "./scoring"
import type { EventCounts } from "./events"

const parsed = parseGradedQuizImport(w03, { language: "cpp" })
if (!parsed.ok) throw new Error("W03 fixture must parse")
const content: GradedQuizContent = parsed.quiz

const now = new Date("2026-12-01T10:00:00Z")
const past = new Date("2026-12-01T09:00:00Z")

type Sat = { userId: number; group: string; variant?: string; answers: GradedAnswers; override?: Record<string, number> }

function student(userId: number, group: string): LiveRosterEntry {
  return { userId, idCode: `6501${userId}`, title: "นาย", name: `นักศึกษา ${userId}`, groupKey: group }
}

/** A roster, every listed Student's submitted + graded attempt, and the report on it. */
function report(sat: Sat[], opts: { roster?: LiveRosterEntry[]; group?: string | null; events?: Map<number, EventCounts> } = {}) {
  const roster = opts.roster ?? sat.map((s) => student(s.userId, s.group))
  const attempts = sat.map((s, i) => ({
    id: 100 + i,
    userId: s.userId,
    versionId: 7,
    variantMap: { A1: s.variant ?? "v1" },
    answers: s.answers,
    startedAt: past,
    deadlineAt: past,
    submittedAt: past,
    submitReason: "user" as const,
  }))
  const scores = new Map<number, QuestionScore[]>(
    attempts.map((a, i) => [
      a.id,
      gradeAttempt(content, a).map((s) => {
        const o = sat[i].override?.[s.questionId]
        return { ...s, points: o ?? s.points, review: null, override: null, auto: s.points }
      }),
    ])
  )
  const results = quizResults({ content, roster, attempts, scores }, now)
  return buildGradedQuizReport({
    content,
    results,
    attempts,
    scores,
    events: opts.events ?? new Map(),
    versionNos: new Map([[7, 2]]),
    groups: [
      { key: "1", label: "กลุ่ม 1" },
      { key: "2", label: "กลุ่ม 2" },
    ],
    group: opts.group ?? null,
  })
}

const V1 = "+a\n+b\n+c\n-c\n-b\n+d\n-d\ncaught e\nend\n-a\n"
const question = (r: ReturnType<typeof report>, id: string) => r.questions.find((q) => q.id === id)!

describe("buildGradedQuizReport (#145)", () => {
  it("overview: submitted vs the roster, the average of the graded totals, narrowed by ?group=", () => {
    const sat: Sat[] = [
      { userId: 1, group: "1", answers: { B1a: "B", B2: "A" } }, // 2
      { userId: 2, group: "1", answers: { B1a: "A" } }, // 0
      { userId: 3, group: "2", answers: { B1a: "B" } }, // 1
    ]
    const roster = [...sat.map((s) => student(s.userId, s.group)), student(4, "2")]
    const all = report(sat, { roster })
    expect(all.overview).toEqual({ enrolled: 4, submitted: 3, graded: 3, complete: 3, average: 1, max: content.maxScore })
    const g2 = report(sat, { roster, group: "2" })
    expect(g2.overview).toMatchObject({ enrolled: 2, submitted: 1, average: 1 })
    expect(g2.students.map((s) => s.userId)).toEqual([3, 4])
    expect(question(g2, "B1a").scored).toBe(1)
  })

  it("the overview's average is over attempts graded in full — one with a short answer waiting is counted apart", () => {
    const r = report([
      { userId: 1, group: "1", answers: { B1a: "B", B2: "A" } }, // 2, nothing waiting
      { userId: 2, group: "1", answers: { B1a: "A", C3: "x" } }, // C3 waits for staff
    ])
    expect(r.overview).toMatchObject({ graded: 2, complete: 1, average: 2 })
  })

  it("per question: percent with full marks and the average of the effective score; an unscored short answer is left out", () => {
    const r = report([
      { userId: 1, group: "1", answers: { B1a: "B", C3: "x" } },
      { userId: 2, group: "1", answers: { B1a: "A" } },
      { userId: 3, group: "1", answers: { B1a: "A" }, override: { B1a: 1 } }, // staff gave it full marks
      { userId: 4, group: "1", answers: { B1a: "C" } },
    ])
    expect(question(r, "B1a")).toMatchObject({ scored: 4, fullPercent: 50, average: 0.5 })
    expect(question(r, "C3")).toMatchObject({ scored: 3, fullPercent: 0, average: 0 }) // the answered one waits for staff
    expect(r.questions.map((q) => q.no)).toEqual([1, 2, 3, 4, 5])
  })

  it("mcq: how many picked each choice, by its text in file order — never by a shuffled letter", () => {
    const r = report([
      { userId: 1, group: "1", answers: { B2: "A" } },
      { userId: 2, group: "1", answers: { B2: "C" } },
      { userId: 3, group: "1", answers: { B2: "C" } },
      { userId: 4, group: "1", answers: {} },
    ])
    const b2 = content.sections[1].questions.find((q) => q.id === "B2")
    if (b2?.type !== "mcq") throw new Error("B2 is mcq")
    expect(question(r, "B2").choices).toEqual(
      b2.choices.map((c) => ({ id: c.id, text: c.text, correct: c.correct, count: { A: 1, B: 0, C: 2, D: 0 }[c.id] }))
    )
  })

  it("trace: the most common wrong outputs after normalizing, with counts, and the average per Variant", () => {
    const wrong = "+a\n+b\nafter e\n"
    const r = report([
      { userId: 1, group: "1", answers: { A1: V1 } },
      { userId: 2, group: "1", answers: { A1: wrong } },
      { userId: 3, group: "1", answers: { A1: "+a\r\n+b   \n\n after  e" } }, // the same once normalized
      { userId: 4, group: "1", answers: { A1: "nope" } },
      { userId: 5, group: "1", variant: "v2", answers: { A1: "" } }, // blank isn't a wrong answer
    ])
    const a1 = question(r, "A1")
    expect(a1.variants).toEqual([
      {
        id: "v1",
        scored: 4,
        average: 0.5, // one full 2, three wrong (below the LCS floor)
        wrongAnswers: [
          { text: "+a\n+b\nafter e", count: 2 },
          { text: "nope", count: 1 },
        ],
      },
      { id: "v2", scored: 1, average: 0, wrongAnswers: [] }, // each Variant's wrong outputs apart
    ])
  })

  it(`trace lists at most ${TOP_WRONG} wrong outputs`, () => {
    const r = report(Array.from({ length: 12 }, (_, i) => ({ userId: i + 1, group: "1", answers: { A1: `wrong ${i}` } })))
    expect(question(r, "A1").variants![0].wrongAnswers).toHaveLength(TOP_WRONG)
  })

  it("fill: the common wrong answers per blank (trimmed); a right or empty blank isn't counted", () => {
    const r = report([
      { userId: 1, group: "1", answers: { B1b: { w: "-Wreorder", fix: "n*10" } } },
      { userId: 2, group: "1", answers: { B1b: { w: "-Wshadow", fix: " n+10 " } } },
      { userId: 3, group: "1", answers: { B1b: { w: "-Wshadow", fix: "" } } },
    ])
    expect(question(r, "B1b").blanks).toEqual([
      { id: "w", wrong: [{ text: "-Wshadow", count: 2 }] },
      { id: "fix", wrong: [{ text: "n+10", count: 1 }] },
    ])
  })

  it("export: รายคน with id, title, name, Group, Version, each question, total, max, reason and event counts; รายข้อ per question", () => {
    const events = new Map([[1, { paste_blocked: 3, visibility: 2, wrong_code: 1 }]])
    const r = report([{ userId: 1, group: "1", answers: { B1a: "B" } }], { roster: [student(1, "1"), student(2, "2")], events })
    const sheets = gradedQuizReportSheets(r)
    expect(sheets.students[0]).toEqual([
      "รหัส",
      "คำนำหน้า",
      "ชื่อ",
      "กลุ่ม",
      "Version",
      "ข้อ 1 (A1)",
      "ข้อ 2 (B1a)",
      "ข้อ 3 (B1b)",
      "ข้อ 4 (B2)",
      "ข้อ 5 (C3)",
      "รวม",
      "เต็ม",
      "เหตุผลการส่ง",
      "จำนวนการวางข้อความ",
      "จำนวนการสลับหน้าต่าง",
    ])
    expect(sheets.students[1]).toEqual(["65011", "นาย", "นักศึกษา 1", "กลุ่ม 1", 2, 0, 1, 0, 0, 0, 1, content.maxScore, "ส่งเอง", 3, 2])
    expect(sheets.students[2]).toEqual(["65012", "นาย", "นักศึกษา 2", "กลุ่ม 2", null, null, null, null, null, null, null, content.maxScore, "", 0, 0])
    expect(sheets.questions).toHaveLength(6)
    expect(sheets.questions[2].slice(0, 8)).toEqual([2, "B1a", "ปรนัย", expect.any(String), 1, 1, 100, 1])
  })
})
