// Lab Student View (#161, SPEC_Lab_Grader §4.1): the one module for what a
// Student is sent about a Lab Submission. Built field by field from an
// allow-list — never the pack, overlay, Fixtures, the raw result, the logs or
// why a check failed — so a field added elsewhere can't leak by default:
//   compile: pass / warnings / the first 20 lines of the compiler's output;
//   I/O: label + pass / fail per case, and for a failed visible case its input,
//        expected output and the last line the program printed;
//   sanitizer / Valgrind: clean, or each visible case that reported with its first 10 lines;
//   a hidden case: label + pass / fail only;
//   hints only when the pack shows them to both; the automatic score and the
//   rubric items waiting for the instructor;
//   the manual points + comment only once the Lab's results are released (#163)
//   — before that "รอผู้สอนตรวจ"; never who scored it or when.
// Staff get the same view plus the raw result, logs and error. Pure.
import { caseRunId, casesOf, stepTimeoutS, type LabResult, type LabStepLog } from "./check"
import { afterDeduction, type DeductionStatus, type MilestoneDeduction } from "./deduction"
import { canScore, manualItems } from "./manual"
import { penaltiesApplied, resultPenalties } from "./penalty"
import { labSubmissionScore } from "./scores"
import type { ManualReview } from "./manual-repository"
import { isGitHubPack, type LabPack, type LabStep } from "./pack"
import type { KilledReason, StepOutcome } from "./rubric"
import type { LabSubmissionRecord, LabSubmissionStatus, LabSubmissionSummary } from "./submissions"
import type { LabWindow, LabWindowState } from "./windows"

export const COMPILE_LINES = 20
export const CHECK_LINES = 10

export interface StudentIoCase {
  id: string
  label: string
  hidden: boolean
  passed: boolean
  /** Why the run was stopped, in Thai; null when it wasn't (or the case is hidden). */
  killed: string | null
  /** A failed visible case only. */
  failure: { input: string; expected: string; lastLine: string } | null
}

export interface StudentCheckCase {
  id: string
  label: string
  hidden: boolean
  /** The tool reported a problem (or the run was stopped). */
  report: boolean
  killed: string | null
  /** The first lines of the report — a visible case that reported only. */
  output: string[]
}

interface StepHead {
  id: string
  label: string
}

export type StudentLabStep =
  | (StepHead & { kind: LabStep["kind"]; skipped: true })
  | (StepHead & {
      kind: "build"
      skipped: false
      ok: boolean
      warnings: number | null
      errors: number
      killed: string | null
      output: string[]
    })
  | (StepHead & { kind: "io"; skipped: false; ok: boolean; passed: number; total: number; cases: StudentIoCase[] })
  | (StepHead & { kind: "io-check"; skipped: false; clean: boolean; cases: StudentCheckCase[] })
  | (StepHead & {
      kind: "run"
      skipped: false
      ok: boolean
      killed: string | null
      passed: number | null
      total: number | null
    })

export interface StudentRubricItem {
  id: string
  label: string
  max: number
  /** The automatic part: what it is worth and what this check earned. */
  auto: { points: number; earned: number } | null
  /** The part the instructor scores by hand (shown as waiting). */
  manual: { points: number; label: string } | null
}

export interface StudentLabResult {
  steps: StudentLabStep[]
  /** Null when the pack shows hints to the instructor only. */
  hints: { id: string; label: string }[] | null
  rubric: StudentRubricItem[]
  autoTotal: number
  /** The rubric items whose manual part the instructor hasn't scored yet. */
  manualPending: string[]
  /** The Pack Penalties that apply (#214): each comes off the whole score. */
  penalties: { id: string; label: string; percent: number }[]
  /** The score after them when the pack has no manual part (it is then final); null otherwise. */
  scoreAfterPenalties: number | null
  /** A GitHub send's required files its commit lacks (#215); empty otherwise. */
  missingFiles: string[]
  /**
   * A GitHub send's commits (#216): each member of the Team that sent it, and how
   * many GitHub tied to no account (they count for no one); null for an upload.
   */
  commits: { members: { userId: number; name: string; count: number }[]; unknownAuthor: number } | null
}

/** A GitHub send's tag and the commit it pointed at when sent (#215); null for an upload. */
export type SubmissionCommitView = { tag: string; sha: string } | null

export interface LabSubmissionView {
  id: number
  submittedAt: string
  isLate: boolean
  status: LabSubmissionStatus
  queuePosition: number | null
  counted: boolean
  commit: SubmissionCommitView
  /** The pack's file names this submission holds (for its source links). */
  files: string[]
  /** Null until checked. */
  result: StudentLabResult | null
  /** The instructor's review (#163); null when unchecked or no release was given. */
  manual: StudentManualView | null
  /** Staff only: the raw result, every step's full output and why a check failed. */
  staff?: { result: LabResult | null; logs: LabStepLog[] | null; error: string | null }
}

/** The Thai words for why a run was stopped (SPEC §3.4). */
export function killedText(killed: KilledReason | null, limits: { timeoutS: number; outputMaxKb: number }): string | null {
  switch (killed) {
    case "timeout":
      return `ใช้เวลานานเกิน ${limits.timeoutS} วินาที (loop ไม่จบ หรือรอ input ที่ไม่มี?)`
    case "memory":
      return "ใช้หน่วยความจำเกินที่กำหนด"
    case "output":
      return `พิมพ์ผลยาวเกิน ${limits.outputMaxKb} KB`
    default:
      return null
  }
}

const firstLines = (text: string, n: number) => {
  const lines = text.replace(/\r\n?/g, "\n").split("\n")
  while (lines.length && lines.at(-1) === "") lines.pop()
  return lines.slice(0, n)
}

type Outcome<K extends string> = Extract<StepOutcome, Record<K, unknown>>
const has = <K extends string>(o: StepOutcome | undefined, key: K): o is Outcome<K> => !!o && key in o

function stepView(step: LabStep, outcome: StepOutcome | undefined, pack: LabPack, logs: Map<string, LabStepLog>): StudentLabStep {
  const head = { id: step.id, label: step.label || step.id }
  if (!outcome || outcome.ok === null) return { ...head, kind: step.kind, skipped: true }
  const killed = (k: KilledReason | null) =>
    killedText(k, { timeoutS: stepTimeoutS(step, pack), outputMaxKb: pack.limits.outputMaxKb })

  switch (step.kind) {
    case "build": {
      const log = logs.get(step.id)
      return {
        ...head,
        kind: "build",
        skipped: false,
        ok: outcome.ok,
        warnings: "warnings" in outcome && typeof outcome.warnings === "number" ? outcome.warnings : null,
        errors: has(outcome, "errors") ? outcome.errors : 0,
        killed: killed(has(outcome, "killed") ? outcome.killed : null),
        output: log ? firstLines(log.stderr || log.stdout, COMPILE_LINES) : [],
      }
    }
    case "io": {
      const detail = has(outcome, "detail") ? outcome.detail : {}
      const cases = step.cases.map((c): StudentIoCase => {
        const d = detail[c.id] as { passed?: boolean; killed?: KilledReason | null; last_line?: string } | undefined
        const passed = d?.passed === true
        return {
          id: c.id,
          label: c.label,
          hidden: c.hidden,
          passed,
          killed: c.hidden ? null : killed(d?.killed ?? null),
          failure: c.hidden || passed ? null : { input: c.stdin, expected: c.expect, lastLine: d?.last_line ?? "" },
        }
      })
      const passed = cases.filter((c) => c.passed).length
      return { ...head, kind: "io", skipped: false, ok: passed === cases.length, passed, total: cases.length, cases }
    }
    case "io-check": {
      const detail = has(outcome, "report_cases") ? outcome.detail : {}
      const cases = casesOf(step, pack).map((c): StudentCheckCase => {
        const d = detail[c.id] as { report?: boolean; killed?: KilledReason | null } | undefined
        // A case missing from the result checked nothing: it isn't clean.
        const report = d?.report !== false
        const log = logs.get(caseRunId(step, c))
        return {
          id: c.id,
          label: c.label,
          hidden: c.hidden,
          report,
          killed: c.hidden ? null : killed(d?.killed ?? null),
          output: !c.hidden && report && log ? firstLines(log.stderr || log.stdout, CHECK_LINES) : [],
        }
      })
      return { ...head, kind: "io-check", skipped: false, clean: cases.every((c) => !c.report), cases }
    }
    case "run":
      return {
        ...head,
        kind: "run",
        skipped: false,
        ok: outcome.ok,
        killed: killed(has(outcome, "killed") ? outcome.killed : null),
        passed: has(outcome, "passed") ? outcome.passed : null,
        total: has(outcome, "total") ? outcome.total : null,
      }
  }
}

/** A checked result as a Student may see it; `memberNames` names the Team's members in its commit counts. */
export function studentLabResult(
  pack: LabPack,
  result: LabResult,
  logs: LabStepLog[] | null,
  memberNames: Record<number, string> = {}
): StudentLabResult {
  const byId = new Map((logs ?? []).map((l) => [l.id, l]))
  const hintLabel = new Map(pack.hints.map((h) => [h.id, h.label]))
  return {
    steps: pack.steps.map((step) => stepView(step, result.steps[step.id], pack, byId)),
    hints:
      pack.hintsVisibleTo === "both"
        ? result.hints.filter((id) => hintLabel.has(id)).map((id) => ({ id, label: hintLabel.get(id)! }))
        : null,
    rubric: pack.rubric.map((r) => ({
      id: r.id,
      label: r.label,
      max: r.max,
      auto: r.auto ? { points: r.auto.points, earned: result.auto_score[r.id] ?? 0 } : null,
      manual: r.manual ? { points: r.manual.points, label: r.manual.label } : null,
    })),
    autoTotal: result.auto_total,
    manualPending: [...result.manual_pending],
    penalties: penaltiesApplied(pack, resultPenalties(result)).map(({ id, label, percent }) => ({ id, label, percent })),
    // With no manual part the score is final now: the one score rule gives it.
    scoreAfterPenalties:
      manualItems(pack).length === 0
        ? labSubmissionScore({ status: "checked", autoTotal: result.auto_total, penalties: resultPenalties(result), pack, scores: {} }).earned
        : null,
    missingFiles: [...(result.missing_files ?? [])],
    commits: result.commits
      ? {
          members: Object.entries(result.commits.by_member).map(([id, count]) => ({
            userId: Number(id),
            name: memberNames[Number(id)] ?? "",
            count,
          })),
          unknownAuthor: result.commits.unknown_author,
        }
      : null,
  }
}

/** What a Student sees of the instructor's review: waiting until released, then the points and comment. */
export type StudentManualView =
  | { released: false }
  | {
      released: true
      /** Each rubric item with a manual part; `earned` null = not scored. */
      items: { id: string; label: string; points: number; earned: number | null }[]
      comment: string
      /** Automatic + manual points of this submission. */
      total: number
    }

/** The Lab's Result Release and this submission's review, for `labSubmissionFor`. */
export interface ManualRelease {
  releasedAt: string | null
  review: ManualReview
}

function manualView(pack: LabPack, sub: LabSubmissionRecord, release: ManualRelease): StudentManualView | null {
  if (!canScore(sub) || manualItems(pack).length === 0) return null
  if (release.releasedAt === null) return { released: false }
  const { scores, comment } = release.review
  const items = manualItems(pack).map((i) => ({ id: i.id, label: i.label, points: i.points, earned: scores[i.id] ?? null }))
  const { earned } = labSubmissionScore({ status: sub.status, autoTotal: sub.autoTotal, penalties: sub.penalties, pack, scores })
  return { released: true, items, comment, total: earned ?? 0 }
}

/**
 * One submission as `viewer` may see it, checked against the pack of the Version
 * it was submitted to. `release` adds the instructor's review as a Student may see
 * it (#163); the reviewer's own page leaves it out (it has the review itself).
 */
export function labSubmissionFor(
  viewer: { staff: boolean },
  pack: LabPack,
  sub: LabSubmissionRecord,
  release?: ManualRelease
): LabSubmissionView {
  return {
    id: sub.id,
    submittedAt: sub.submittedAt,
    isLate: sub.isLate,
    status: sub.status,
    queuePosition: sub.queuePosition,
    counted: sub.counted,
    commit: sub.commit,
    files: Object.keys(sub.files),
    result: sub.result ? studentLabResult(pack, sub.result, sub.logs, sub.memberNames) : null,
    manual: release ? manualView(pack, sub, release) : null,
    ...(viewer.staff ? { staff: { result: sub.result, logs: sub.logs, error: sub.error } } : {}),
  }
}

/** One submission in a Student's list: when, late, where its check is, its automatic score. */
export interface StudentSubmissionItem {
  id: number
  submittedAt: string
  isLate: boolean
  status: LabSubmissionStatus
  queuePosition: number | null
  autoTotal: number | null
  counted: boolean
  commit: SubmissionCommitView
}

/**
 * A GitHub Lab as a Student sees it (#215): the tag to push, the files it must
 * have, and their Team's repository — `team` null = no Team yet (they can't send).
 */
export interface StudentGitHubLab {
  tagName: string
  requiredFiles: string[]
  team: { teamNo: number; repository: { owner: string; name: string } | null } | null
}

/** A Lab as a Student sees it: what to upload, their window, their submissions (newest first). */
export interface StudentLabPage {
  id: number
  title: string
  weekNo: number | null
  /** What to upload; empty for a GitHub Lab. */
  files: { name: string; maxKb: number }[]
  /** Sent from GitHub instead (#215); null for an upload Lab. */
  github: StudentGitHubLab | null
  window: { opensAt: string | null; dueAt: string | null; closesAt: string | null; state: LabWindowState }
  maxPoints: number
  submissions: StudentSubmissionItem[]
  /** Their Milestone Deduction (#220) — only once the Milestone's results are released; null otherwise. */
  deduction: StudentMilestoneDeduction | null
}

/** What a Student sees of their Milestone Deduction: their Check score, the deduction and staff's reason. */
export interface StudentMilestoneDeduction {
  status: DeductionStatus
  percent: number
  reason: string | null
  check: { earned: number; max: number } | null
  /** Their Counted Lab Submission's points after its Pack Penalties and the deduction; null when none is scored. */
  total: number | null
}

/** Their deduction as they may see it: nothing before the Lab's Result Release (#220). */
export function deductionForStudent(
  releasedAt: string | null,
  d: MilestoneDeduction | null,
  scored: number | null
): StudentMilestoneDeduction | null {
  if (releasedAt === null || d === null) return null
  return {
    status: d.status,
    percent: d.percent,
    reason: d.reason,
    check: d.check,
    total: scored === null ? null : afterDeduction(scored, d),
  }
}

const toIso = (d: Date | null) => d?.toISOString() ?? null

export const studentSubmissionItem = (s: LabSubmissionSummary): StudentSubmissionItem => ({
  id: s.id,
  submittedAt: s.submittedAt,
  isLate: s.isLate,
  status: s.status,
  queuePosition: s.queuePosition,
  autoTotal: s.autoTotal,
  counted: s.counted,
  commit: s.commit,
})

export function labPageForStudent(
  lab: { id: number; title: string; weekNo: number | null },
  pack: LabPack,
  window: LabWindow | null,
  state: LabWindowState,
  submissions: LabSubmissionSummary[],
  team: StudentGitHubLab["team"] = null,
  deduction: StudentMilestoneDeduction | null = null
): StudentLabPage {
  return {
    id: lab.id,
    title: lab.title,
    weekNo: lab.weekNo,
    files: pack.files.map((f) => ({ name: f.name, maxKb: f.maxKb })),
    github: isGitHubPack(pack)
      ? { tagName: pack.github.tagName, requiredFiles: [...pack.github.requiredFiles], team }
      : null,
    window: { opensAt: toIso(window?.opensAt ?? null), dueAt: toIso(window?.dueAt ?? null), closesAt: toIso(window?.closesAt ?? null), state },
    maxPoints: pack.maxPoints,
    submissions: submissions.map(studentSubmissionItem),
    deduction,
  }
}
