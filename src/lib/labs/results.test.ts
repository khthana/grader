import { describe, expect, it } from "vitest"
import { samplePackJson } from "@/lib/test-support/lab"
import { parseLabPackJson } from "./pack"
import { labResultsCsv, type LabResultRow } from "./results"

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
})
