// A Lab Pack's rubric conditions (SPEC_Lab_Grader §5.6, #159) — the one rule for
// what a condition may say (`conditionError`, used when the pack is read) and
// whether it holds for a checked submission (`scoreRubric`). `commits.mine >= n`
// (#216, GitHub packs only) makes its item scored per Student, from each
// member's commit count (`labs/commits.ts`). Pure.
import type { LabStep, RubricItem } from "./pack"

export type KilledReason = "timeout" | "memory" | "output"

/** What one step gave (`result_json.steps[<id>]`, snake_case as stored). */
export type StepOutcome =
  | { ok: null; skipped: string }
  | { ok: boolean; warnings?: number; errors: number; killed: KilledReason | null }
  | {
      ok: boolean
      all_pass: boolean
      passed: number
      total: number
      failed_ids: string[]
      detail: Record<string, IoCaseDetail>
    }
  | { ok: true; clean: boolean; report_cases: string[]; detail: Record<string, CheckCaseDetail> }
  | { ok: boolean; exit: number | null; killed: KilledReason | null }
  | {
      ok: boolean
      exit: number | null
      killed: KilledReason | null
      all_pass: boolean
      passed: number
      total: number
      passed_ids: string[]
      failed_ids: string[]
      no_sanitizer_report: boolean
    }

export interface IoCaseDetail {
  passed: boolean
  exit: number | null
  killed: KilledReason | null
  last_line: string
}

export interface CheckCaseDetail {
  /** This case raised what the step detects (a sanitizer report, Valgrind's exit 99). */
  report: boolean
  exit: number | null
  killed: KilledReason | null
}

export type Condition =
  | { kind: "flag"; step: string; flag: Flag }
  | { kind: "compare"; step: string; field: string; op: "==" | ">="; value: number }
  | { kind: "pass"; step: string; ids: string[] }
  /** The Student's own commits up to the sent one (#216). */
  | { kind: "commits"; value: number }

const FLAGS = ["ok", "all_pass", "clean", "no_sanitizer_report"] as const
type Flag = (typeof FLAGS)[number]

const STEP = "[A-Za-z0-9_-]{1,64}"
const FLAG_RE = new RegExp(`^(${STEP})\\.(${FLAGS.join("|")})$`)
const COMPARE_RE = new RegExp(`^(${STEP})\\.([a-z_]+)\\s*(==|>=)\\s*(-?\\d+(?:\\.\\d+)?)$`)
const PASS_RE = new RegExp(`^(${STEP})\\.pass\\(([^)]*)\\)$`)
const ID_RE = new RegExp(`^${STEP}$`)
const COMMITS_RE = /^commits\.mine\s*>=\s*(\d+)$/

export function parseCondition(cond: string): Condition | null {
  const s = cond.trim()
  let m = COMMITS_RE.exec(s)
  if (m) return { kind: "commits", value: Number(m[1]) }
  m = FLAG_RE.exec(s)
  if (m) return { kind: "flag", step: m[1], flag: m[2] as Flag }
  m = COMPARE_RE.exec(s)
  if (m) return { kind: "compare", step: m[1], field: m[2], op: m[3] as "==" | ">=", value: Number(m[4]) }
  m = PASS_RE.exec(s)
  if (m) {
    const ids = m[2].split(",").map((id) => id.trim())
    if (ids.every((id) => ID_RE.test(id))) return { kind: "pass", step: m[1], ids }
  }
  return null
}

/** A run step read as pass-lines (an unknown parse counts too: it is already an error of its own). */
const isPassLines = (s: LabStep) => s.kind === "run" && s.parse !== "exit-code"

/** The flags and numeric fields a step gives, by what kind of step it is. */
function fieldsOf(step: LabStep): { flags: Flag[]; numbers: string[] } {
  switch (step.kind) {
    case "build":
      return { flags: ["ok"], numbers: step.countWarnings ? ["warnings", "errors"] : ["errors"] }
    case "io":
      return { flags: ["ok", "all_pass"], numbers: ["passed", "total"] }
    case "io-check":
      return { flags: ["ok", "clean"], numbers: [] }
    case "run":
      return isPassLines(step)
        ? { flags: ["ok", "all_pass", "no_sanitizer_report"], numbers: ["exit", "passed", "total"] }
        : { flags: ["ok"], numbers: ["exit"] }
  }
}

/** Where a condition is written: a GitHub pack's rubric may count commits; a penalty never does. */
export type ConditionPlace = { github: boolean; penalty?: boolean }

/** Why a condition can't be used with these steps (Thai, for the pack's author), or null. */
export function conditionError(cond: string, steps: LabStep[], place: ConditionPlace = { github: false }): string | null {
  const c = parseCondition(cond)
  if (!c) {
    return `อ่านเงื่อนไข "${cond}" ไม่ได้ — ใช้ <step>.ok / all_pass / clean / no_sanitizer_report, <step>.<field> == n, <step>.<field> >= n, <step>.pass(id,...) หรือ commits.mine >= n`
  }
  if (c.kind === "commits") {
    if (place.penalty) return "commits.mine ใช้ใน penalties ไม่ได้ — คิดรายคน ใช้ได้เฉพาะใน rubric"
    return place.github ? null : 'commits.mine ใช้ได้เฉพาะ pack ที่ส่งจาก GitHub ("source": "github")'
  }
  const step = steps.find((s) => s.id === c.step)
  if (!step) return `ไม่พบ step "${c.step}"`
  const { flags, numbers } = fieldsOf(step)
  switch (c.kind) {
    case "flag":
      return flags.includes(c.flag) ? null : `step ${step.kind} "${step.id}" ไม่มี ${c.flag} (มี ${flags.join(", ")})`
    case "compare":
      return numbers.includes(c.field)
        ? null
        : `step ${step.kind} "${step.id}" ไม่มีค่า ${c.field}${numbers.length ? ` (มี ${numbers.join(", ")})` : ""}`
    case "pass":
      if (step.kind === "io") {
        const unknown = c.ids.filter((id) => !step.cases.some((t) => t.id === id))
        return unknown.length ? `step "${step.id}" ไม่มี case ${unknown.join(", ")}` : null
      }
      return isPassLines(step) ? null : `pass(...) ใช้ได้กับ step io หรือ run ที่ parse เป็น pass-lines เท่านั้น`
  }
}

/**
 * Whether a condition holds; a skipped step (or a field it didn't give) makes it
 * false. `mine`: the Student's commit count — without it `commits.mine` is false.
 */
export function evalCondition(cond: string, steps: Record<string, StepOutcome>, mine?: number): boolean {
  const c = parseCondition(cond)
  if (c?.kind === "commits") return mine !== undefined && mine >= c.value
  const outcome = c && steps[c.step]
  if (!c || !outcome || "skipped" in outcome) return false
  const fields = outcome as unknown as Record<string, unknown>
  switch (c.kind) {
    case "flag":
      return fields[c.flag] === true
    case "compare": {
      const v = fields[c.field]
      if (typeof v !== "number") return false
      return c.op === "==" ? v === c.value : v >= c.value
    }
    case "pass":
      return passRatio(c, fields) === 1
  }
}

/** The share of `pass(ids)` that passed (0 when the step gave no case results). */
function passRatio(c: Extract<Condition, { kind: "pass" }>, fields: Record<string, unknown>): number {
  if (Array.isArray(fields.passed_ids)) {
    const passed = fields.passed_ids as string[]
    return c.ids.filter((id) => passed.includes(id)).length / c.ids.length
  }
  if (Array.isArray(fields.failed_ids) && fields.detail) {
    const failed = fields.failed_ids as string[]
    return c.ids.filter((id) => !failed.includes(id)).length / c.ids.length
  }
  return 0
}

/** A rubric item scored per Student (#216): its automatic part counts the Student's own commits. */
export const isPerStudentItem = (item: Pick<RubricItem, "auto">) =>
  !!item.auto?.all.some((cond) => parseCondition(cond)?.kind === "commits")

export interface RubricScore {
  /** The Team's items (every item, for an upload Lab). */
  auto_score: Record<string, number>
  auto_total: number
  manual_pending: string[]
  /** Per-Student items' points by member user id (#216); absent when the pack has none. */
  member_score?: Record<string, Record<string, number>>
}

/** One item's automatic points (`all`: all or nothing; `ratio`: rounded down to 0.5). */
function autoPoints(auto: NonNullable<RubricItem["auto"]>, steps: Record<string, StepOutcome>, mine?: number): number {
  const { points, all, mode } = auto
  if (mode === "ratio") {
    const c = parseCondition(all[0])
    const outcome = c?.kind === "pass" ? steps[c.step] : undefined
    const ratio =
      c?.kind === "pass" && outcome && !("skipped" in outcome)
        ? passRatio(c, outcome as unknown as Record<string, unknown>)
        : 0
    return Math.floor(points * ratio * 2) / 2
  }
  return all.every((cond) => evalCondition(cond, steps, mine)) ? points : 0
}

/**
 * Each rubric item's automatic points. A per-Student item (#216) is scored for
 * each member of `commitsByMember` (user id → their commits) into
 * `member_score`, never into the Team's `auto_score` / `auto_total`.
 */
export function scoreRubric(
  rubric: RubricItem[],
  steps: Record<string, StepOutcome>,
  commitsByMember?: Record<string, number>
): RubricScore {
  const auto_score: Record<string, number> = {}
  const member_score: Record<string, Record<string, number>> = {}
  for (const item of rubric) {
    if (!item.auto) continue
    if (!isPerStudentItem(item)) {
      auto_score[item.id] = autoPoints(item.auto, steps)
      continue
    }
    for (const [userId, mine] of Object.entries(commitsByMember ?? {})) {
      ;(member_score[userId] ??= {})[item.id] = autoPoints(item.auto, steps, mine)
    }
  }
  return {
    auto_score,
    auto_total: Object.values(auto_score).reduce((s, v) => s + v, 0),
    manual_pending: rubric.filter((r) => r.manual).map((r) => r.id),
    ...(rubric.some(isPerStudentItem) ? { member_score } : {}),
  }
}
