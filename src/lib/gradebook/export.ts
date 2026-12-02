// Pure Scorebook → spreadsheet mapper. Turns a gradebook into an array-of-arrays
// (header + one row per student) ready for XLSX.utils.aoa_to_sheet. Mirrors
// enrollments/export.ts#rosterToSheet.

import type { Gradebook } from "./repository"
import type { GradedQuizSection } from "@/lib/graded-quizzes/scores"
import { categoryHeader } from "@/lib/graded-quizzes/category"
import { isCategoryFinal } from "@/lib/graded-quizzes/scores"
import { NOT_FINAL_LABEL, pendingLabel } from "@/lib/graded-quizzes/labels"
import type { ScorebookStatus } from "./status"

const PERSON_HEADERS = ["#", "รหัสนักศึกษา", "คำนำหน้า", "ชื่อ - นามสกุล"]
const IDENTITY_HEADERS = [...PERSON_HEADERS, "สถานะ"]

const STATUS_LABEL: Record<ScorebookStatus, string> = {
  complete: "ส่งครบ",
  late: "ส่งช้า",
  missing: "ค้างส่ง",
  "none-due": "ยังไม่ถึงกำหนด",
}

export function gradebookToSheet(gradebook: Gradebook): string[][] {
  const { problems, students } = gradebook

  // Per-week problem number (resets each week), matching the on-screen header
  // and the /problems "ลำดับ". The week is kept in the label because the sheet's
  // header is a single flat row — without it every week would repeat "ข้อ 1…".
  const perWeekCount = new Map<number, number>()
  const problemLabels = problems.map((p) => {
    const n = (perWeekCount.get(p.weekNo) ?? 0) + 1
    perWeekCount.set(p.weekNo, n)
    return `สัปดาห์ ${p.weekNo} ข้อ ${n}`
  })

  const header = [...IDENTITY_HEADERS, ...problemLabels, "รวม"]

  const rows = students.map((s, idx) => {
    let total = 0
    const scoreCells = problems.map((p) => {
      const score = s.scores[p.id]
      if (score == null) return ""
      total += score
      return String(score)
    })
    return [
      String(idx + 1),
      s.idCode ?? "",
      s.title ?? "",
      s.name,
      STATUS_LABEL[s.status],
      ...scoreCells,
      String(total),
    ]
  })

  return [header, ...rows]
}

// A Category Score section — Graded Quizzes (#146) or Labs (#163) — as its own
// sheet: a column per released item, then the Category Score. An item with
// nothing counted is left blank. The last column, รอตรวจ, names each item with
// something still waiting for review — counted 0 so far, so that row's scores
// aren't final (#148).
export function categorySectionToSheet(section: GradedQuizSection): string[][] {
  const header = [
    ...PERSON_HEADERS,
    ...section.quizzes.map((q) => `${q.title} (/${q.max})`),
    categoryHeader(section.settings),
    "รอตรวจ",
  ]
  const pendingNote = (s: GradedQuizSection["students"][number]) => {
    if (isCategoryFinal(s)) return ""
    const quizzes = section.quizzes.filter((q) => s.pending[q.id] > 0)
    return `${quizzes.map((q) => `${q.title}: ${pendingLabel(s.pending[q.id])}`).join(", ")} — ${NOT_FINAL_LABEL}`
  }
  const rows = section.students.map((s, idx) => [
    String(idx + 1),
    s.idCode ?? "",
    s.title ?? "",
    s.name,
    ...section.quizzes.map((q) => (s.scores[q.id] == null ? "" : String(s.scores[q.id]))),
    String(s.category),
    pendingNote(s),
  ])
  return [header, ...rows]
}
