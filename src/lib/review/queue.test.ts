import { describe, expect, it } from "vitest"
import { NO_GROUP } from "@/lib/quizzes/windows"
import { compareByStudentId, groupParamOf, inQueue, parseGroupParam } from "./queue"

const student = (
  studentIdCode: string | null,
  studentName: string,
  over: Partial<{ studentGroup: string | null; reviewedAt: string | null; studentTitle: string | null }> = {}
) => ({ studentIdCode, studentName, studentTitle: null, studentGroup: null, reviewedAt: null, ...over })

const all = { query: "", group: null, pendingOnly: false }

describe("Review queue (#224)", () => {
  it("search matches any part of the Student ID — the last 4 digits work", () => {
    const s = student("65011234", "สมชาย ใจดี")
    expect(inQueue(s, { ...all, query: "1234" })).toBe(true)
    expect(inQueue(s, { ...all, query: "6501" })).toBe(true)
    expect(inQueue(s, { ...all, query: " 1234 " })).toBe(true)
    expect(inQueue(s, { ...all, query: "9999" })).toBe(false)
  })

  it("search matches any part of the name, Title included, ignoring case", () => {
    const s = student("65011234", "Somchai Jaidee", { studentTitle: "นาย" })
    expect(inQueue(s, { ...all, query: "jaid" })).toBe(true)
    expect(inQueue(s, { ...all, query: "นาย" })).toBe(true)
  })

  it("an empty search keeps everyone", () => {
    expect(inQueue(student(null, "x"), all)).toBe(true)
  })

  it("filters by Group; ไม่ระบุกลุ่ม matches a Student with none", () => {
    const g1 = student("1", "a", { studentGroup: "1" })
    const none = student("2", "b", { studentGroup: null })
    expect(inQueue(g1, { ...all, group: "1" })).toBe(true)
    expect(inQueue(none, { ...all, group: "1" })).toBe(false)
    expect(inQueue(none, { ...all, group: NO_GROUP })).toBe(true)
    expect(inQueue(student("3", "c", { studentGroup: "  " }), { ...all, group: NO_GROUP })).toBe(true)
  })

  it("รอตรวจ keeps only unreviewed rows", () => {
    expect(inQueue(student("1", "a", { reviewedAt: "2026-12-01T00:00:00Z" }), { ...all, pendingOnly: true })).toBe(false)
    expect(inQueue(student("1", "a"), { ...all, pendingOnly: true })).toBe(true)
  })

  it("sorts by Student ID; a Student without one goes last, by name", () => {
    const rows = [student("65010003", "c"), student(null, "ข"), student("65010001", "a"), student(null, "ก")]
    expect(rows.sort(compareByStudentId).map((r) => r.studentIdCode ?? r.studentName)).toEqual([
      "65010001",
      "65010003",
      "ก",
      "ข",
    ])
  })

  it("round-trips the ?group= value: absent = every Group, 'none' = ไม่ระบุกลุ่ม", () => {
    expect(parseGroupParam(null)).toBeNull()
    expect(parseGroupParam("")).toBeNull()
    expect(parseGroupParam("none")).toBe(NO_GROUP)
    expect(parseGroupParam("2")).toBe("2")
    expect(groupParamOf(NO_GROUP)).toBe("none")
    expect(groupParamOf("2")).toBe("2")
    expect(groupParamOf(null)).toBeNull()
  })
})
