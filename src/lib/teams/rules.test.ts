import { describe, it, expect } from "vitest"
import { checkJoin, parseTeamLines, planTeams, type RosterEntry } from "./rules"

const roster: RosterEntry[] = [
  { userId: 1, sid: "66010001", group: "1" },
  { userId: 2, sid: "66010002", group: "1" },
  { userId: 3, sid: "66010003", group: "1" },
  { userId: 4, sid: "66010004", group: "1" },
  { userId: 5, sid: "66010005", group: "2" },
  { userId: 6, sid: "66010006", group: null },
  { userId: 7, sid: "66010007", group: null },
]

describe("parseTeamLines (#211)", () => {
  it.each([
    ["one Team per line, ids split by spaces, commas or tabs", "66010001 66010002\n66010003,66010004\t66010005", [
      { lineNo: 1, line: "66010001 66010002", sids: ["66010001", "66010002"] },
      { lineNo: 2, line: "66010003,66010004\t66010005", sids: ["66010003", "66010004", "66010005"] },
    ]],
    ["blank lines skipped, numbered as pasted", "\r\n66010001\r\n\r\n66010002\r\n", [
      { lineNo: 2, line: "66010001", sids: ["66010001"] },
      { lineNo: 4, line: "66010002", sids: ["66010002"] },
    ]],
  ])("%s", (_name, text, expected) => {
    expect(parseTeamLines(text)).toEqual(expected)
  })
})

describe("planTeams (#211)", () => {
  const plan = (text: string, teamed: number[] = []) => planTeams(parseTeamLines(text), roster, new Set(teamed))

  it("creates a Team for each valid line — 1 to 3 enrolled Students of one Group", () => {
    expect(plan("66010001 66010002\n66010005\n66010006 66010007")).toEqual({
      teams: [
        { lineNo: 1, userIds: [1, 2] },
        { lineNo: 2, userIds: [5] },
        { lineNo: 3, userIds: [6, 7] },
      ],
      problems: [],
    })
  })

  it.each([
    ["an id not enrolled in the Course", "66010001 66019999", "ไม่ได้ลงทะเบียนในรายวิชานี้: 66019999"],
    ["more than 3 members", "66010001 66010002 66010003 66010004", "มีสมาชิกเกิน 3 คน"],
    ["members of different Groups", "66010001 66010005", "สมาชิกอยู่ต่างกลุ่มเรียน (กลุ่ม 1, กลุ่ม 2)"],
    ["a Group and no Group are different", "66010001 66010006", "สมาชิกอยู่ต่างกลุ่มเรียน (กลุ่ม 1, ไม่ระบุกลุ่ม)"],
    ["the same id twice on a line", "66010001 66010001", "รหัสซ้ำในบรรทัดเดียวกัน: 66010001"],
  ])("reports %s, creating nothing for that line", (_name, text, reason) => {
    expect(plan(text)).toEqual({ teams: [], problems: [{ lineNo: 1, line: text, reason }] })
  })

  it("reports a Student already in a Team — from before, or from an earlier line", () => {
    expect(plan("66010001 66010002\n66010002 66010003\n66010004", [4])).toEqual({
      teams: [{ lineNo: 1, userIds: [1, 2] }],
      problems: [
        { lineNo: 2, line: "66010002 66010003", reason: "อยู่ในทีมอื่นแล้ว: 66010002" },
        { lineNo: 3, line: "66010004", reason: "อยู่ในทีมอื่นแล้ว: 66010004" },
      ],
    })
  })
})

describe("checkJoin (#211) — moving a Student into a Team", () => {
  const s = (userId: number, group: string | null) => ({ userId, group })

  it.each([
    ["a Team of the same Group with room", s(3, "1"), [s(1, "1"), s(2, "1")], null],
    ["a full Team", s(4, "1"), [s(1, "1"), s(2, "1"), s(3, "1")], "ทีมนี้มีสมาชิกครบ 3 คนแล้ว"],
    ["a Team of another Group", s(5, "2"), [s(1, "1")], "นักศึกษาอยู่กลุ่ม 2 แต่ทีมนี้เป็นกลุ่ม 1"],
    ["the Team they are already in", s(1, "1"), [s(1, "1"), s(2, "1")], "นักศึกษาอยู่ในทีมนี้แล้ว"],
  ])("%s", (_name, student, members, problem) => {
    expect(checkJoin(student, members)).toBe(problem)
  })
})
