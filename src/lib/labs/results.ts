// One Lab's results as CSV for staff (#163, SPEC_Lab_Grader §8): a row per
// Student on the roster with their Counted Lab Submission — when, late, each
// rubric item's points (automatic + manual), the automatic and manual totals,
// the Pack Penalties applied (#214), the total after them, the review state and
// the comment. `labResultsCsv` is pure; the
// loader reads what the review table reads plus the per-item scores.
import type { Queryable } from "@/lib/db"
import type { CourseKey } from "@/lib/courses/types"
import { listLiveRoster } from "@/lib/graded-quizzes/live"
import { groupLabel } from "@/lib/quizzes/windows"
import { csvText } from "@/lib/csv"
import { manualTotal, reviewState, type ManualScores, type ReviewState } from "./manual"
import { listManualReviews } from "./manual-repository"
import type { LabPack } from "./pack"
import { penaltiesApplied, penaltyText } from "./penalty"
import type { LabDetail } from "./repository"
import { versionPack } from "./review-loader"
import type { RosterStudent } from "./review"
import { labSubmissionScore } from "./scores"
import { listCountedSubmissions, type LabSubmissionStatus } from "./submissions"

export interface LabResultRow extends RosterStudent {
  /** Null = not submitted. */
  submission: {
    submittedAt: string
    isLate: boolean
    status: LabSubmissionStatus
    autoTotal: number | null
    penalties: string[]
    /** Rubric id → automatic points (null until checked). */
    autoScores: Record<string, number> | null
    scores: ManualScores
    comment: string
    pack: LabPack
  } | null
}

const STATE_LABEL: Record<ReviewState, string> = {
  "not-submitted": "ยังไม่ส่ง",
  pending: "รอตรวจ",
  reviewed: "ตรวจแล้ว",
}

const num = (v: number | null | undefined) => (v === null || v === undefined ? "" : String(v))

/** The CSV text (with a UTF-8 BOM so Excel reads the Thai), columns by the current Version's rubric. */
export function labResultsCsv(pack: LabPack, rows: LabResultRow[]): string {
  const header = [
    "ลำดับ",
    "รหัส",
    "คำนำหน้า",
    "ชื่อ",
    "กลุ่ม",
    "ส่งเมื่อ",
    "ส่งช้า",
    ...pack.rubric.map((r) => `${r.id} ${r.label} (/${r.max})`),
    "อัตโนมัติ",
    "ผู้สอน",
    "หักคะแนน",
    "รวม",
    "เต็ม",
    "สถานะ",
    "คอมเมนต์",
  ]
  const lines = rows.map((row, idx) => {
    const s = row.submission
    const checked = s?.autoScores ?? null
    const item = (id: string) => {
      if (!s || !checked) return ""
      const manual = s.scores[id]
      return num(Math.round(((checked[id] ?? 0) + (manual ?? 0)) * 100) / 100)
    }
    return [
      String(idx + 1),
      row.idCode ?? "",
      row.title ?? "",
      row.name,
      groupLabel(row.groupKey),
      s?.submittedAt ?? "",
      s?.isLate ? "ส่งช้า" : "",
      ...pack.rubric.map((r) => item(r.id)),
      num(s && checked ? s.autoTotal : null),
      num(s ? manualTotal(s.pack, s.scores) : null),
      s ? penaltiesApplied(s.pack, s.penalties).map(penaltyText).join("; ") : "",
      num(s ? labSubmissionScore(s).earned : null),
      String(pack.maxPoints),
      STATE_LABEL[s ? reviewState(s.pack, s, s.scores) : "not-submitted"],
      s?.comment ?? "",
    ]
  })
  return csvText([header, ...lines])
}

export async function loadLabResults(db: Queryable, course: CourseKey, lab: LabDetail): Promise<LabResultRow[]> {
  const roster = await listLiveRoster(db, course)
  const counted = await listCountedSubmissions(db, lab.id)
  const reviews = await listManualReviews(
    db,
    [...counted.values()].map((s) => s.id)
  )
  return roster.map(({ userId, idCode, title, name, groupKey }) => {
    const sub = counted.get(userId)
    const review = sub ? reviews.get(sub.id) : undefined
    return {
      userId,
      idCode,
      title,
      name,
      groupKey,
      submission: sub
        ? {
            submittedAt: sub.submittedAt,
            isLate: sub.isLate,
            status: sub.status,
            autoTotal: sub.autoTotal,
            penalties: sub.penalties,
            autoScores: sub.status === "checked" && sub.result ? sub.result.auto_score : null,
            scores: review?.scores ?? {},
            comment: review?.comment ?? "",
            pack: versionPack(lab, sub.versionId),
          }
        : null,
    }
  })
}
