// The manager's review of a Lab (#162, SPEC_Lab_Grader §7): the class table and
// one Student's review page, built from what the loader read. Pure — the
// loader (`review-loader.ts`) does the reading; the filter is client-safe.
import type { LabResult, LabStepLog } from "./check"
import { afterDeduction, type Deductions, type MilestoneDeduction } from "./deduction"
import { labSubmissionScore } from "./scores"
import { canReuseScores, isReviewed, manualItems, manualTotal, reviewState, type ManualItem, type ReviewState } from "./manual"
import type { ManualReview } from "./manual-repository"
import type { LabPack } from "./pack"
import type { ManualHistoryEntry } from "./manual-repository"
import { penaltiesApplied, penaltyText } from "./penalty"
import { hintLines } from "./source"
import { labSubmissionFor, type LabSubmissionView } from "./student-view"
import type { LabSubmissionRecord, LabSubmissionStatus, LabSubmissionSummary } from "./submissions"

export interface RosterStudent {
  userId: number
  idCode: string | null
  title: string | null
  name: string
  groupKey: string
}

export interface ReviewRow extends RosterStudent {
  /** Their Counted Lab Submission; null = not submitted. */
  submissionId: number | null
  submittedAt: string | null
  isLate: boolean
  status: LabSubmissionStatus | null
  autoTotal: number | null
  /** Null until checked. */
  hintCount: number | null
  /** A build step didn't pass; null until checked. */
  buildFailed: boolean | null
  manualTotal: number | null
  /** The Pack Penalties its check applied (#214), as text. */
  penalties: string[]
  state: ReviewState
  /** They have a Lab Extension (#164). */
  extended: boolean
  /** Their Milestone Deduction (#220); null for a Lab that isn't a Project Milestone. */
  deduction: MilestoneDeduction | null
  /** A Milestone's Counted Lab Submission's points after its Pack Penalties and the deduction; null otherwise or until checked. */
  milestoneTotal: number | null
}

export type ReviewFilter = "all" | "hints" | "no-hints" | "build-failed" | "pending"

export const REVIEW_FILTERS: { value: ReviewFilter; label: string }[] = [
  { value: "all", label: "ทั้งหมด" },
  { value: "hints", label: "มี hint" },
  { value: "no-hints", label: "ไม่มี hint" },
  { value: "build-failed", label: "build ไม่ผ่าน" },
  { value: "pending", label: "ยังไม่ตรวจ" },
]

/** Whether a row shows under a filter of the class table. */
export function matchesReviewFilter(row: ReviewRow, filter: ReviewFilter): boolean {
  switch (filter) {
    case "all":
      return true
    case "hints":
      return (row.hintCount ?? 0) > 0
    case "no-hints":
      return row.hintCount === 0
    case "build-failed":
      return row.buildFailed === true
    case "pending":
      return row.state === "pending"
  }
}

/** Any build step that ran and didn't pass. */
export const buildFailed = (pack: LabPack, result: LabResult) =>
  pack.steps.some((s) => s.kind === "build" && result.steps[s.id]?.ok === false)

/** One row per Student on the roster, in roster order. */
export function reviewRows(
  roster: RosterStudent[],
  counted: Map<number, LabSubmissionSummary & { result: LabResult | null }>,
  packOf: (versionId: number) => LabPack,
  reviews: Map<number, ManualReview>,
  extended: ReadonlySet<number> = new Set(),
  deductions: Deductions | null = null
): ReviewRow[] {
  return roster.map((student) => {
    const sub = counted.get(student.userId) ?? null
    const pack = sub ? packOf(sub.versionId) : null
    const scores = sub ? (reviews.get(sub.id)?.scores ?? {}) : {}
    const result = sub?.status === "checked" ? sub.result : null
    return {
      ...student,
      submissionId: sub?.id ?? null,
      submittedAt: sub?.submittedAt ?? null,
      isLate: sub?.isLate ?? false,
      status: sub?.status ?? null,
      autoTotal: sub?.autoTotal ?? null,
      hintCount: result ? result.hints.length : null,
      buildFailed: result && pack ? buildFailed(pack, result) : null,
      manualTotal: pack ? manualTotal(pack, scores) : null,
      penalties: pack && sub ? penaltiesApplied(pack, sub.penalties).map(penaltyText) : [],
      state: pack ? reviewState(pack, sub, scores) : "not-submitted",
      extended: extended.has(student.userId),
      deduction: deductions?.of(student.userId) ?? null,
      milestoneTotal: deductions && pack && sub ? milestoneTotal(pack, sub, scores, deductions.of(student.userId)) : null,
    }
  })
}

export interface ReviewFile {
  name: string
  text: string
  /** Line number (1-based) → the labels of the hints raised on it. */
  hintLines: Record<number, string[]>
}

export interface ReviewHint {
  id: string
  label: string
  /** The rubric item it informs (the pack's hint `rubric`); null = a general hint. */
  rubric: string | null
  /** Where a `match` hint was found; empty for `absent` / `special` hints. */
  lines: { file: string; line: number }[]
}

export interface ReviewEarlier {
  id: number
  submittedAt: string
  scores: Record<string, number>
  comment: string
  /** Hints and tail comment the same as this one's — "ใช้คะแนนเดิม" may copy them. */
  canReuse: boolean
}

export interface StudentReview {
  student: RosterStudent
  /** Newest first; the first counts. */
  submissions: LabSubmissionSummary[]
  /** The one on screen, null when they haven't submitted. */
  submission: LabSubmissionView | null
  files: ReviewFile[]
  /** Every hint raised, whatever the pack shows Students. */
  hints: ReviewHint[]
  /** The rubric items some pack hint links to — "ไม่มี hint" under one of them means checked and clean. */
  hintedItems: string[]
  /** Null when the pack doesn't show it (`show_tail_comment`). */
  tailComment: string | null
  /** The Runner steps' logs to download. */
  logs: { id: string; step: string }[]
  items: ManualItem[]
  manual: ManualReview
  /** Manual scores a new Lab Version cleared from this submission (#165), oldest first. */
  history: ManualHistoryEntry[]
  reviewed: boolean
  /** The latest earlier submission with manual points — shown for reference. */
  earlier: ReviewEarlier | null
  /** Their Milestone Deduction (#220); null for a Lab that isn't a Project Milestone. */
  deduction: MilestoneDeduction | null
  /** The shown submission's points after its Pack Penalties and the deduction — only for a Milestone's Counted one. */
  milestoneTotal: number | null
  /** Neighbours in roster order (j / k). */
  prevUserId: number | null
  nextUserId: number | null
}

/** One Student's review page: the selected submission read for a manager. */
export function studentReview(input: {
  student: RosterStudent
  roster: RosterStudent[]
  submissions: LabSubmissionSummary[]
  record: LabSubmissionRecord | null
  pack: LabPack | null
  reviews: Map<number, ManualReview>
  /** The earlier submissions' results, by id (for "ใช้คะแนนเดิม"). */
  results: Map<number, LabResult | null>
  /** The shown submission's cleared manual scores. */
  history?: ManualHistoryEntry[]
  deduction?: MilestoneDeduction | null
}): StudentReview {
  const { student, roster, submissions, record, pack, reviews, results, history = [], deduction = null } = input
  const at = roster.findIndex((r) => r.userId === student.userId)
  const nav = {
    prevUserId: at > 0 ? roster[at - 1].userId : null,
    nextUserId: at >= 0 && at < roster.length - 1 ? roster[at + 1].userId : null,
  }
  const extra = {
    deduction,
    milestoneTotal: deduction && record?.counted && pack ? milestoneTotal(pack, record, reviews.get(record.id)?.scores ?? {}, deduction) : null,
  }
  const empty: ManualReview = { scores: {}, comment: "", given: {} }
  if (!record || !pack) {
    return {
      student,
      submissions,
      submission: null,
      files: [],
      hints: [],
      hintedItems: [],
      tailComment: null,
      logs: [],
      items: [],
      manual: empty,
      history: [],
      reviewed: false,
      earlier: null,
      ...nav,
    ...extra,
    }
  }

  const byId = new Map(pack.hints.map((h) => [h.id, h]))
  const found = new Map<string, { file: string; line: number }[]>()
  const files = Object.entries(record.files).map(([name, f]): ReviewFile => {
    const lines: Record<number, string[]> = {}
    for (const [id, nums] of Object.entries(hintLines(pack.hints, f.text))) {
      for (const n of nums) (lines[n] ??= []).push(byId.get(id)?.label ?? id)
      found.set(id, [...(found.get(id) ?? []), ...nums.map((line) => ({ file: name, line }))])
    }
    return { name, text: f.text, hintLines: lines }
  })
  const manual = reviews.get(record.id) ?? empty
  // `submissions` is newest first: the first older one with points is the latest.
  const shown = submissions.findIndex((s) => s.id === record.id)
  const earlierSub = submissions
    .slice(shown + 1)
    .find((s) => Object.keys(reviews.get(s.id)?.scores ?? {}).length > 0)
  const earlierReview = earlierSub ? reviews.get(earlierSub.id)! : null
  return {
    student,
    submissions,
    submission: labSubmissionFor({ staff: true }, pack, record),
    files,
    hints: (record.result?.hints ?? []).map((id) => ({
      id,
      label: byId.get(id)?.label ?? id,
      rubric: byId.get(id)?.rubric ?? null,
      lines: found.get(id) ?? [],
    })),
    hintedItems: [...new Set(pack.hints.flatMap((h) => (h.rubric ? [h.rubric] : [])))],
    tailComment: pack.showTailComment ? (record.result?.tail_comment ?? "") : null,
    logs: (record.logs ?? []).map((l: LabStepLog) => ({ id: l.id, step: l.step })),
    items: manualItems(pack),
    manual,
    history,
    reviewed: isReviewed(pack, record, manual.scores),
    earlier:
      earlierSub && earlierReview
        ? {
            id: earlierSub.id,
            submittedAt: earlierSub.submittedAt,
            scores: earlierReview.scores,
            comment: earlierReview.comment,
            canReuse:
              record.status === "checked" &&
              canReuseScores(results.get(earlierSub.id) ?? null, record.result),
          }
        : null,
    ...nav,
    ...extra,
  }
}

/** A Milestone submission's points after its Pack Penalties and the Student's deduction (#220); null until checked. */
function milestoneTotal(
  pack: LabPack,
  sub: Pick<LabSubmissionSummary, "status" | "autoTotal" | "penalties">,
  scores: Record<string, number>,
  deduction: MilestoneDeduction
): number | null {
  const { earned } = labSubmissionScore({ status: sub.status, autoTotal: sub.autoTotal, penalties: sub.penalties, pack, scores })
  return earned === null ? null : afterDeduction(earned, deduction)
}
