import { describe, expect, it } from "vitest"
import { samplePackJson } from "@/lib/test-support/lab"
import { parseLabPackJson } from "./pack"
import { labResultsCsv, type LabResultRow } from "./results"
import { milestoneDeduction } from "./deduction"

const pack = (() => {
  const p = parseLabPackJson(samplePackJson())
  if (!p.ok) throw new Error("pack")
  return p.pack
})()

const row = (over: Partial<LabResultRow> = {}): LabResultRow => ({
  userId: 1,
  idCode: "65010001",
  title: null,
  name: "สมชาย",
  groupKey: "",
  submission: null,
  deduction: null,
  ...over,
})

const lines = (csv: string) => csv.replace(/^﻿/, "").trimEnd().split("\r\n")

describe("labResultsCsv", () => {
  it("a text field starting like a formula is written as text, never run by a spreadsheet", () => {
    const csv = labResultsCsv(pack, [row({ name: "=HYPERLINK(1)" }), row({ name: "@SUM(A1)" }), row({ name: "+1" })])
    const [, ...rows] = lines(csv)
    expect(rows[0]).toContain(",'=HYPERLINK(1),")
    expect(rows[1]).toContain(",'@SUM(A1),")
    expect(rows[2]).toContain(",'+1,")
  })

  it("a submission not checked yet has no points in any score column", () => {
    const sub = {
      submittedAt: "2026-12-02T10:00:00.000Z",
      isLate: false,
      status: "queued" as const,
      autoTotal: null,
      penalties: [],
      autoScores: null,
      scores: {},
      comment: "",
      pack,
    }
    const [header, data] = lines(labResultsCsv(pack, [row({ submission: sub })]))
    const cols = data.split(",")
    const at = (name: string) => cols[header.split(",").indexOf(name)]
    expect([at("อัตโนมัติ"), at("ผู้สอน"), at("รวม")]).toEqual(["", "", ""])
  })

  it("a Project Milestone adds the Check score and deduction; รวม is after it (#220)", () => {
    const sub = {
      submittedAt: "2026-12-02T10:00:00.000Z",
      isLate: false,
      status: "checked" as const,
      autoTotal: 10,
      penalties: [],
      autoScores: {},
      scores: {},
      comment: "",
      pack,
    }
    const failed = milestoneDeduction({ kind: "taken", earned: 1, max: 3 }, null)
    const sick = milestoneDeduction({ kind: "absent" }, { percent: 0, reason: "ลาป่วย" })
    const [header, a, b] = lines(labResultsCsv(pack, [row({ submission: sub, deduction: failed }), row({ submission: sub, deduction: sick })]))
    const at = (line: string, name: string) => line.split(",")[header.split(",").indexOf(name)]
    expect([at(a, "Milestone Check"), at(a, "หักรายบุคคล"), at(a, "รวม")]).toEqual(["Milestone Check 1/3", "หัก 30%", "7"])
    expect([at(b, "Milestone Check"), at(b, "หักรายบุคคล"), at(b, "รวม")]).toEqual(["ไม่ได้สอบ Milestone Check", "หัก 0% — ลาป่วย", "10"])
  })

  it("any other Lab has no deduction columns", () => {
    const [header] = lines(labResultsCsv(pack, [row()]))
    expect(header).not.toContain("หักรายบุคคล")
  })
})
