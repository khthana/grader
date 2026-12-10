import { describe, expect, it } from "vitest"
import { samplePackJson } from "@/lib/test-support/lab"
import { NO_GROUP } from "@/lib/quizzes/windows"
import { parseLabPackJson, type LabPack } from "./pack"
import { labReleaseWarnings } from "./release"
import { buildLabSection, labSubmissionScore, type LabScoreInput } from "./scores"
import type { LabSubmissionStatus } from "./submissions"
import type { LabWindow } from "./windows"

const pack: LabPack = (() => {
  const p = parseLabPackJson(samplePackJson())
  if (!p.ok) throw new Error("pack")
  return p.pack
})()
// The sample pack: max 10; manual items R2 (1 point) and R5 (2 points).

const student = (userId: number) => ({ userId, idCode: `650${userId}`, title: null, name: `S${userId}` })
const sub = (
  over: Partial<{ status: LabSubmissionStatus; autoTotal: number | null; scores: Record<string, number>; penalties: string[]; pack: LabPack }> = {}
) => ({
  status: "checked" as LabSubmissionStatus,
  autoTotal: 5,
  penalties: [] as string[],
  pack,
  scores: {},
  ...over,
})

describe("labSubmissionScore", () => {
  it("checked and reviewed: automatic + manual, nothing pending", () => {
    expect(labSubmissionScore(sub({ scores: { R2: 1, R5: 1.5 } }))).toEqual({ earned: 7.5, pending: 0 })
  })
  it("checked, a manual item not scored: it counts 0 and is pending", () => {
    expect(labSubmissionScore(sub({ scores: { R2: 0.5 } }))).toEqual({ earned: 5.5, pending: 1 })
  })
  it("still in the queue: no score yet, every manual item pending", () => {
    expect(labSubmissionScore(sub({ status: "queued", autoTotal: null }))).toEqual({ earned: null, pending: 2 })
  })
  // Pack Penalties (#214): off the whole score — automatic and staff points together.
  it("its applied Pack Penalties come off automatic + manual; several multiply", () => {
    const penalised: LabPack = {
      ...pack,
      penalties: [
        { id: "warn", label: "มี warning", when: "build.warnings >= 1", percent: 20 },
        { id: "half", label: "ครึ่ง", when: "build.ok", percent: 50 },
      ],
    }
    const scored = { pack: penalised, scores: { R2: 1, R5: 2 } }
    expect(labSubmissionScore(sub({ ...scored, penalties: ["warn"] })).earned).toBe(6.4)
    expect(labSubmissionScore(sub({ ...scored, penalties: ["warn", "half"] })).earned).toBe(3.2)
    expect(labSubmissionScore(sub({ ...scored, penalties: [] })).earned).toBe(8)
  })
  it("a check that failed: no score, nothing it could wait for", () => {
    expect(labSubmissionScore(sub({ status: "error", autoTotal: null }))).toEqual({ earned: null, pending: 0 })
  })
})

describe("buildLabSection", () => {
  const lab = (over: Partial<LabScoreInput>): LabScoreInput => ({
    id: 1,
    title: "Lab 1",
    weekNo: 3,
    releasedAt: "2026-12-02T00:00:00.000Z",
    pack,
    counted: new Map(),
    ...over,
  })

  it("a column per released Lab; an unreleased Lab is never in it", () => {
    const section = buildLabSection({
      settings: { scaleTo: 20, dropLowest: 0 },
      labs: [
        lab({ id: 1, counted: new Map([[1, sub({ autoTotal: 8, scores: { R2: 1, R5: 1 } })]]) }),
        lab({ id: 2, title: "Lab 2", releasedAt: null, counted: new Map([[1, sub({ autoTotal: 0 })]]) }),
      ],
      students: [student(1), student(2)],
    })
    expect(section.quizzes).toEqual([{ id: 1, title: "Lab 1", weekNo: 3, max: 10 }])
    expect(section.students[0]).toMatchObject({ userId: 1, scores: { 1: 10 }, pending: { 1: 0 }, category: 20 })
    // Not submitted: blank, 0% in the Category Score.
    expect(section.students[1]).toMatchObject({ userId: 2, scores: { 1: null }, pending: { 1: 0 }, category: 0 })
  })

  it("the Lab Category Score drops the lowest and scales, like Graded Quizzes", () => {
    const section = buildLabSection({
      settings: { scaleTo: 10, dropLowest: 1 },
      labs: [
        lab({ id: 1, counted: new Map([[1, sub({ autoTotal: 2, scores: { R2: 0, R5: 0 } })]]) }),
        lab({ id: 2, counted: new Map([[1, sub({ autoTotal: 7, scores: { R2: 1, R5: 0 } })]]) }),
      ],
      students: [student(1)],
    })
    expect(section.students[0].category).toBe(8)
  })

  it("an unreviewed manual item is pending (counted 0 meanwhile)", () => {
    const section = buildLabSection({
      settings: { scaleTo: 10, dropLowest: 0 },
      labs: [lab({ counted: new Map([[1, sub({ autoTotal: 7 })]]) })],
      students: [student(1)],
    })
    expect(section.students[0]).toMatchObject({ scores: { 1: 7 }, pending: { 1: 2 }, category: 7 })
  })
})

describe("labReleaseWarnings", () => {
  const now = new Date("2026-12-02T10:00:00Z")
  const win = (w: Partial<LabWindow>): LabWindow => ({ groupKey: "1", opensAt: null, dueAt: null, closesAt: null, ...w })
  const before = new Date("2026-12-01T00:00:00Z")
  const after = new Date("2026-12-03T00:00:00Z")

  it("nothing to warn about: every window closed, nobody waiting", () => {
    expect(labReleaseWarnings({ windows: [win({ opensAt: before, dueAt: before, closesAt: before })], extensions: [], pending: 0 }, now)).toEqual([])
  })

  it("names each Group still taking work or scheduled, and the Students waiting for review", () => {
    expect(
      labReleaseWarnings(
        {
          windows: [
            win({ groupKey: "1", opensAt: before, dueAt: after, closesAt: after }),
            win({ groupKey: "2", opensAt: before, dueAt: before, closesAt: after }),
            win({ groupKey: NO_GROUP, opensAt: after }),
            win({ groupKey: "4" }),
          ],
          extensions: [],
          pending: 3,
        },
        now
      )
    ).toEqual([
      "กลุ่ม 1 ยังเปิดรับงานอยู่",
      "กลุ่ม 2 ยังรับงานส่งช้าอยู่",
      "ไม่ระบุกลุ่ม นัดเปิดรับงานไว้แล้ว แต่ยังไม่ถึงเวลา",
      "ยังมีงานที่รอตรวจ 3 คน",
    ])
  })

  it("counts the Lab Extensions not closed yet — open, late or scheduled (#164)", () => {
    const ext = (opensAt: Date, dueAt: Date | null, closesAt: Date) => ({ opensAt, dueAt, closesAt })
    expect(
      labReleaseWarnings(
        {
          windows: [],
          extensions: [ext(before, after, after), ext(before, before, after), ext(after, null, after), ext(before, before, before)],
          pending: 0,
        },
        now
      )
    ).toEqual(["ขยายเวลาส่งให้ 3 คน ที่ยังไม่ปิด"])
  })
})
