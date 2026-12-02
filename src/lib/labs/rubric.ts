// A Lab Pack's rubric conditions (SPEC_Lab_Grader §5.6, #159) — the one rule for
// what a condition may say (`conditionError`, used when the pack is read) and
// whether it holds for a checked submission (`scoreRubric`). Pure.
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

const FLAGS = ["ok", "all_pass", "clean", "no_sanitizer_report"] as const
type Flag = (typeof FLAGS)[number]

const STEP = "[A-Za-z0-9_-]{1,64}"
const FLAG_RE = new RegExp(`^(${STEP})\\.(${FLAGS.join("|")})$`)
const COMPARE_RE = new RegExp(`^(${STEP})\\.([a-z_]+)\\s*(==|>=)\\s*(-?\\d+(?:\\.\\d+)?)$`)
const PASS_RE = new RegExp(`^(${STEP})\\.pass\\(([^)]*)\\)$`)
const ID_RE = new RegExp(`^${STEP}$`)

export function parseCondition(cond: string): Condition | null {
  const s = cond.trim()
  let m = FLAG_RE.exec(s)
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

/** Why a condition can't be used with these steps (Thai, for the pack's author), or null. */
export function conditionError(cond: string, steps: LabStep[]): string | null {
  const c = parseCondition(cond)
  if (!c) {
    return `อ่านเงื่อนไข "${cond}" ไม่ได้ — ใช้ <step>.ok / all_pass / clean / no_sanitizer_report, <step>.<field> == n, <step>.<field> >= n หรือ <step>.pass(id,...)`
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

/** Whether a condition holds; a skipped step (or a field it didn't give) makes it false. */
export function evalCondition(cond: string, steps: Record<string, StepOutcome>): boolean {
  const c = parseCondition(cond)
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

export interface RubricScore {
  auto_score: Record<string, number>
  auto_total: number
  manual_pending: string[]
}

/** Each rubric item's automatic points (`all`: all or nothing; `ratio`: rounded down to 0.5). */
export function scoreRubric(rubric: RubricItem[], steps: Record<string, StepOutcome>): RubricScore {
  const auto_score: Record<string, number> = {}
  for (const item of rubric) {
    if (!item.auto) continue
    const { points, all, mode } = item.auto
    let earned: number
    if (mode === "ratio") {
      const c = parseCondition(all[0])
      const outcome = c && steps[c.step]
      const ratio =
        c?.kind === "pass" && outcome && !("skipped" in outcome)
          ? passRatio(c, outcome as unknown as Record<string, unknown>)
          : 0
      earned = Math.floor(points * ratio * 2) / 2
    } else {
      earned = all.every((cond) => evalCondition(cond, steps)) ? points : 0
    }
    auto_score[item.id] = earned
  }
  return {
    auto_score,
    auto_total: Object.values(auto_score).reduce((s, v) => s + v, 0),
    manual_pending: rubric.filter((r) => r.manual).map((r) => r.id),
  }
}
