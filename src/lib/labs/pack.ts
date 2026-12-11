// The Lab Pack (SPEC_Lab_Grader §5, #159): what an instructor uploads to say how
// a Lab is checked — pack.json + overlay/ (files copied into the job folder) +
// fixtures/ (sample submissions with expected.json). `parseLabPack(zip)` is the
// one reader: the pack in the shape the app uses, or every error with its path.
// Pure (the zip is read in memory).
import { unzipSync, strFromU8 } from "fflate"
import { parseCondition, conditionError } from "./rubric"
import type { PackPenalty } from "./penalty"

export interface LabPackFile {
  name: string
  maxKb: number
}

export interface LabLimits {
  buildTimeoutS: number
  runTimeoutS: number
  valgrindTimeoutS: number | null
  outputMaxKb: number
}

export const MATCH_MODES = ["last-line-endswith", "last-line-equals", "contains-line"] as const
export type MatchMode = (typeof MATCH_MODES)[number]
export const DETECTS = ["sanitizer", "exit-99"] as const
export type Detect = (typeof DETECTS)[number]
export const PARSERS = ["exit-code", "pass-lines"] as const
export type RunParser = (typeof PARSERS)[number]

export interface IoCase {
  id: string
  label: string
  stdin: string
  expect: string
  /** A Student sees only its label and pass / fail. */
  hidden: boolean
}

interface StepBase {
  id: string
  label: string
  /** The step that must be `ok` for this one to run; otherwise it is skipped. */
  needs: string | null
  /** Overrides the pack's limit for this step. */
  timeoutS: number | null
}

export type LabStep =
  | (StepBase & { kind: "build"; cmd: string; countWarnings: boolean })
  | (StepBase & { kind: "io"; bin: string; match: MatchMode; cases: IoCase[] })
  | (StepBase & { kind: "io-check"; bin: string; wrapper: string[]; cases: string; detect: Detect })
  | (StepBase & { kind: "run"; argv: string[]; parse: RunParser })

export type LabStepKind = LabStep["kind"]

export type HintRule = { match: string } | { absent: string } | { special: "no-tail-comment" }

export interface LabHint {
  id: string
  label: string
  rule: HintRule
  /** The rubric item this hint informs — shown under that item while scoring. Absent: a general hint. */
  rubric?: string
}

export interface RubricItem {
  id: string
  label: string
  max: number
  auto: { points: number; label: string; all: string[]; mode: "all" | "ratio" } | null
  manual: { points: number; label: string } | null
}

/** Where a GitHub pack's work comes from (#215): the Team's repository at a tag. */
export interface GitHubSource {
  /** The tag the Team pushes (`m1`). */
  tagName: string
  /** Files the commit must have — a missing one is listed in the result, checking goes on. */
  requiredFiles: string[]
  /** The most the repository may hold, unpacked. */
  repoMaxMb: number
}

export interface LabPack {
  title: string
  maxPoints: number
  files: LabPackFile[]
  limits: LabLimits
  steps: LabStep[]
  hints: LabHint[]
  hintsVisibleTo: "instructor" | "both"
  showTailComment: boolean
  rubric: RubricItem[]
  /**
   * `source: "github"` (#215): sent from the Team's repository; `files` is then
   * empty. Null — or absent, in a pack stored before #215 — for an upload Lab.
   */
  github?: GitHubSource | null
  /** Whole-score deductions (#214); optional only because a pack stored before them has none — read with `packPenalties`. */
  penalties?: PackPenalty[]
}

/** A sample submission and what checking it must give (dotted paths into the result). */
export interface LabFixture {
  name: string
  files: Record<string, Uint8Array>
  expected: Record<string, unknown>
}

export interface LabPackError {
  /** Path into pack.json (`steps[1].cases[0].expect`) or the zip (`fixtures/02.cpp`); "" = the upload. */
  path: string
  message: string
}

export type LabPackJsonResult = { ok: true; pack: LabPack; notices: string[] } | { ok: false; errors: LabPackError[] }

export type LabPackResult =
  | { ok: true; pack: LabPack; overlay: Record<string, Uint8Array>; fixtures: LabFixture[]; notices: string[] }
  | { ok: false; errors: LabPackError[] }

type Obj = Record<string, unknown>
const isObject = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v)
const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "")
const isPositive = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0
const isStringList = (v: unknown): v is string[] => Array.isArray(v) && v.every((s) => typeof s === "string")
const ID = /^[A-Za-z0-9_-]{1,64}$/
const KINDS: readonly LabStepKind[] = ["build", "io", "io-check", "run"]

/** Keys of an old pack.json the system doesn't use (it numbers Versions and checks with its own Runner). */
const UNUSED_KEYS = ["id", "version", "image"]
const GITHUB_KEYS = ["tag_name", "required_files", "repo_max_mb"]
const TOP_KEYS = [
  "format", "title", "max_points", "files", "limits", "steps", "hints",
  "hints_visible_to", "show_tail_comment", "rubric", "penalties", "source", ...GITHUB_KEYS, ...UNUSED_KEYS,
]
const STEP_KEYS: Record<LabStepKind, string[]> = {
  build: ["cmd", "count_warnings"],
  io: ["bin", "match", "cases"],
  "io-check": ["bin", "wrapper", "cases", "detect"],
  run: ["argv", "cmd", "parse"],
}
const COMMON_STEP_KEYS = ["id", "kind", "label", "needs", "timeout_s"]

/**
 * A Student's (or overlay) file name: relative, `/`-separated, no `.` / `..` parts,
 * not under `.grader/` (the Runner's build folder) — what the Runner accepts.
 */
export function isJobFileName(name: string): boolean {
  if (!name || name.length > 200 || name.startsWith("/") || name.includes("\\") || name.includes("\0")) return false
  const parts = name.split("/")
  return parts.every((p) => p !== "" && p !== "." && p !== "..") && parts[0] !== ".grader"
}

class Collector {
  errors: LabPackError[] = []
  add(path: string, message: string) {
    this.errors.push({ path, message })
  }
  /** An id (a step, case, hint or rubric item): well-formed and not already in `seen`, which it joins. */
  id(raw: unknown, seen: Set<string>, path: string): string {
    const id = typeof raw === "string" ? raw : ""
    if (!ID.test(id)) this.add(path, "id ต้องเป็นตัวอักษร ตัวเลข _ หรือ - (ไม่เกิน 64 ตัว)")
    else if (seen.has(id)) this.add(path, `id "${id}" ซ้ำ`)
    seen.add(id)
    return id
  }
}

export function parseLabPackJson(input: unknown): LabPackJsonResult {
  if (!isObject(input)) return { ok: false, errors: [{ path: "", message: "pack.json ต้องเป็น JSON object" }] }
  const c = new Collector()
  const notices: string[] = []

  if (input.format !== 1) c.add("format", 'ต้องเป็น format 1 (ใส่ "format": 1)')
  for (const key of Object.keys(input)) {
    if (!TOP_KEYS.includes(key)) c.add(key, `ไม่รู้จัก key "${key}"`)
  }
  const unused = UNUSED_KEYS.filter((k) => k in input)
  if (unused.length) {
    notices.push(
      `ไม่ใช้ ${unused.map((k) => `"${k}"`).join(", ")} ใน pack.json — เลข Version ระบบกำหนดเอง และตรวจด้วย Runner ของระบบ`,
    )
  }

  const title = text(input.title)
  if (!title) c.add("title", "ต้องมี title")
  const maxPoints = input.max_points
  if (!isPositive(maxPoints)) c.add("max_points", "max_points ต้องเป็นจำนวนบวก")

  const github = parseSource(input, c)
  const files = github ? [] : parseFiles(input.files, c)
  const limits = parseLimits(input.limits, c)
  const steps = parseSteps(input.steps, c)
  const hints = parseHints(input.hints, c)

  const hintsVisibleTo = input.hints_visible_to ?? "instructor"
  if (hintsVisibleTo !== "instructor" && hintsVisibleTo !== "both") {
    c.add("hints_visible_to", 'hints_visible_to ต้องเป็น "instructor" หรือ "both"')
  }
  const showTailComment = input.show_tail_comment ?? false
  if (typeof showTailComment !== "boolean") c.add("show_tail_comment", "show_tail_comment ต้องเป็น true หรือ false")

  const rubric = parseRubric(input.rubric, steps, !!github, c)
  const rubricIds = new Set(rubric.map((r) => r.id))
  if (Array.isArray(input.hints)) {
    input.hints.forEach((h, i) => {
      if (isObject(h) && h.rubric !== undefined && !rubricIds.has(h.rubric as string)) {
        c.add(`hints[${i}].rubric`, `rubric ต้องเป็น id ของข้อใน rubric ไม่พบ "${String(h.rubric)}"`)
      }
    })
  }
  const penalties = parsePenalties(input.penalties, steps, c)
  const rubricMax = rubric.reduce((s, r) => s + r.max, 0)
  if (isPositive(maxPoints) && rubric.length && Math.abs(rubricMax - maxPoints) > 1e-9) {
    c.add("max_points", `max_points (${maxPoints}) ไม่เท่ากับผลรวม max ของ rubric (${rubricMax})`)
  }

  if (c.errors.length) return { ok: false, errors: c.errors }
  return {
    ok: true,
    notices,
    pack: {
      title,
      maxPoints: maxPoints as number,
      files,
      limits: limits!,
      steps,
      hints,
      hintsVisibleTo: hintsVisibleTo as LabPack["hintsVisibleTo"],
      showTailComment: showTailComment as boolean,
      rubric,
      penalties,
      github,
    },
  }
}

/** A tag name git and GitHub both take: no `..`, no leading `-` or `/`. */
const TAG = /^(?![-/.])(?!.*\.\.)[A-Za-z0-9._/-]{1,100}$/
/**
 * Unpacked repositories stay within what a pack zip may hold. The Runner takes
 * a job's files only up to RUNNER_MAX_FILES_MB (default 5): a bigger repository
 * is refused there and the submission records why.
 */
export const REPO_MAX_MB = 50

/** `source` and its keys: the GitHub source of a `"github"` pack, null for an upload one. */
function parseSource(input: Obj, c: Collector): GitHubSource | null {
  const source = input.source ?? "upload"
  if (source !== "upload" && source !== "github") {
    c.add("source", 'source ต้องเป็น "upload" หรือ "github"')
    return null
  }
  if (source === "upload") {
    for (const key of GITHUB_KEYS) if (key in input) c.add(key, `${key} ใช้ได้กับ pack ที่ source เป็น "github" เท่านั้น`)
    return null
  }
  if ("files" in input) c.add("files", 'pack ที่ source เป็น "github" ใช้ required_files แทน files')
  const tagName = typeof input.tag_name === "string" ? input.tag_name : ""
  if (!TAG.test(tagName)) c.add("tag_name", "tag_name ต้องเป็นชื่อ tag เช่น m1 (ตัวอักษร ตัวเลข . _ - /)")
  const required = input.required_files
  const requiredFiles = isStringList(required) ? required : []
  if (!isStringList(required) || required.length === 0) c.add("required_files", "required_files ต้องเป็นรายการไฟล์อย่างน้อย 1 ไฟล์")
  requiredFiles.forEach((name, i) => {
    if (!isJobFileName(name)) c.add(`required_files[${i}]`, "ชื่อไฟล์ต้องเป็น path แบบ relative ไม่มี .. ไม่อยู่ใน .grader/ และยาวไม่เกิน 200 ตัว")
  })
  if (new Set(requiredFiles).size !== requiredFiles.length) c.add("required_files", "required_files มีชื่อซ้ำ")
  const repoMaxMb = input.repo_max_mb
  if (!isPositive(repoMaxMb) || repoMaxMb > REPO_MAX_MB) c.add("repo_max_mb", `repo_max_mb ต้องเป็นจำนวนบวกไม่เกิน ${REPO_MAX_MB}`)
  return { tagName, requiredFiles, repoMaxMb: isPositive(repoMaxMb) ? repoMaxMb : 0 }
}

/** Whether the pack's work is sent from GitHub (#215). */
export const isGitHubPack = (pack: Pick<LabPack, "github">): pack is LabPack & { github: GitHubSource } => !!pack.github

function parseFiles(raw: unknown, c: Collector): LabPackFile[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    c.add("files", "files ต้องมีไฟล์ที่นักศึกษาส่งอย่างน้อย 1 ไฟล์")
    return []
  }
  const seen = new Set<string>()
  return raw.map((f, i) => {
    const path = `files[${i}]`
    if (!isObject(f)) {
      c.add(path, "ต้องเป็น object { name, max_kb }")
      return { name: "", maxKb: 0 }
    }
    const name = typeof f.name === "string" ? f.name : ""
    if (!isJobFileName(name)) c.add(`${path}.name`, "ชื่อไฟล์ต้องเป็น path แบบ relative ไม่มี .. ไม่อยู่ใน .grader/ และยาวไม่เกิน 200 ตัว")
    else if (seen.has(name)) c.add(`${path}.name`, `ชื่อไฟล์ "${name}" ซ้ำ`)
    seen.add(name)
    if (!isPositive(f.max_kb)) c.add(`${path}.max_kb`, "max_kb ต้องเป็นจำนวนบวก")
    return { name, maxKb: isPositive(f.max_kb) ? f.max_kb : 0 }
  })
}

function parseLimits(raw: unknown, c: Collector): LabLimits | null {
  if (!isObject(raw)) {
    c.add("limits", "ต้องมี limits { build_timeout_s, run_timeout_s, output_max_kb }")
    return null
  }
  const num = (key: string, required: boolean, max: number): number | null => {
    const v = raw[key]
    if (v === undefined && !required) return null
    if (!isPositive(v) || v > max) {
      c.add(`limits.${key}`, `${key} ต้องเป็นจำนวนบวกไม่เกิน ${max}`)
      return null
    }
    return v
  }
  const buildTimeoutS = num("build_timeout_s", true, 600)
  const runTimeoutS = num("run_timeout_s", true, 600)
  const valgrindTimeoutS = num("valgrind_timeout_s", false, 600)
  const outputMaxKb = num("output_max_kb", true, 1024)
  return { buildTimeoutS: buildTimeoutS ?? 0, runTimeoutS: runTimeoutS ?? 0, valgrindTimeoutS, outputMaxKb: outputMaxKb ?? 0 }
}

function parseSteps(raw: unknown, c: Collector): LabStep[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    c.add("steps", "steps ต้องมีอย่างน้อย 1 step")
    return []
  }
  const steps: LabStep[] = []
  const ids = new Set<string>()
  raw.forEach((s, i) => {
    const path = `steps[${i}]`
    if (!isObject(s)) {
      c.add(path, "step ต้องเป็น object")
      return
    }
    const earlier = new Set(ids)
    const id = c.id(s.id, ids, `${path}.id`)
    const kind = s.kind as LabStepKind
    if (!KINDS.includes(kind)) {
      c.add(`${path}.kind`, "kind ต้องเป็น build, io, io-check หรือ run")
      return
    }
    for (const key of Object.keys(s)) {
      if (!COMMON_STEP_KEYS.includes(key) && !STEP_KEYS[kind].includes(key)) c.add(`${path}.${key}`, `step ${kind} ไม่รู้จัก key "${key}"`)
    }
    let needs: string | null = null
    if (s.needs !== undefined) {
      if (typeof s.needs === "string" && earlier.has(s.needs)) needs = s.needs
      else c.add(`${path}.needs`, `needs ต้องอ้าง step ที่อยู่ก่อนหน้า ไม่พบ "${String(s.needs)}"`)
    }
    let timeoutS: number | null = null
    if (s.timeout_s !== undefined) {
      if (isPositive(s.timeout_s) && s.timeout_s <= 600) timeoutS = s.timeout_s
      else c.add(`${path}.timeout_s`, "timeout_s ต้องเป็นจำนวนบวกไม่เกิน 600")
    }
    const base: StepBase = { id, label: text(s.label), needs, timeoutS }
    const step = parseStep(kind, s, base, path, steps, c)
    if (step) steps.push(step)
  })
  return steps
}

function parseStep(kind: LabStepKind, s: Obj, base: StepBase, path: string, earlier: LabStep[], c: Collector): LabStep | null {
  const bin = () => {
    const b = text(s.bin)
    if (!b) c.add(`${path}.bin`, "ต้องมี bin (path ของโปรแกรม เช่น .grader/lab1)")
    return b
  }
  switch (kind) {
    case "build": {
      const cmd = text(s.cmd)
      if (!cmd) c.add(`${path}.cmd`, "step build ต้องมี cmd")
      if (s.count_warnings !== undefined && typeof s.count_warnings !== "boolean") {
        c.add(`${path}.count_warnings`, "count_warnings ต้องเป็น true หรือ false")
      }
      return { ...base, kind, cmd, countWarnings: s.count_warnings !== false }
    }
    case "io": {
      const b = bin()
      const match = s.match as MatchMode
      if (!MATCH_MODES.includes(match)) c.add(`${path}.match`, `match ต้องเป็น ${MATCH_MODES.join(", ")}`)
      return { ...base, kind, bin: b, match, cases: parseCases(s.cases, `${path}.cases`, c) }
    }
    case "io-check": {
      const b = bin()
      const io = earlier.find((e) => e.kind === "io" && e.id === s.cases)
      if (!io) c.add(`${path}.cases`, 'cases ต้องเป็น id ของ step io ที่อยู่ก่อนหน้า (เช่น "io")')
      const wrapper = s.wrapper ?? []
      if (!isStringList(wrapper)) c.add(`${path}.wrapper`, "wrapper ต้องเป็นรายการ string")
      const detect = s.detect as Detect
      if (!DETECTS.includes(detect)) c.add(`${path}.detect`, `detect ต้องเป็น ${DETECTS.join(" หรือ ")}`)
      return { ...base, kind, bin: b, wrapper: isStringList(wrapper) ? wrapper : [], cases: io ? io.id : "", detect }
    }
    case "run": {
      const parse = (s.parse ?? "exit-code") as RunParser
      if (!PARSERS.includes(parse)) c.add(`${path}.parse`, `parse ต้องเป็น ${PARSERS.join(" หรือ ")}`)
      const hasArgv = s.argv !== undefined
      const hasCmd = s.cmd !== undefined
      let argv: string[] = []
      if (hasArgv === hasCmd) c.add(path, "step run ต้องมี argv หรือ cmd อย่างใดอย่างหนึ่ง")
      else if (hasArgv) {
        if (isStringList(s.argv) && s.argv.length) argv = s.argv
        else c.add(`${path}.argv`, "argv ต้องเป็นรายการ string อย่างน้อย 1 ตัว")
      } else if (text(s.cmd)) argv = ["bash", "-c", text(s.cmd)]
      else c.add(`${path}.cmd`, "cmd ต้องเป็นข้อความ")
      return { ...base, kind, argv, parse }
    }
  }
}

function parseCases(raw: unknown, path: string, c: Collector): IoCase[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    c.add(path, "step io ต้องมี cases อย่างน้อย 1 ข้อ")
    return []
  }
  const ids = new Set<string>()
  return raw.map((t, i) => {
    const p = `${path}[${i}]`
    if (!isObject(t)) {
      c.add(p, "case ต้องเป็น object { id, stdin, expect }")
      return { id: "", label: "", stdin: "", expect: "", hidden: false }
    }
    const id = c.id(t.id, ids, `${p}.id`)
    if (typeof t.stdin !== "string") c.add(`${p}.stdin`, "stdin ต้องเป็นข้อความ")
    if (typeof t.expect !== "string" || !t.expect.trim()) c.add(`${p}.expect`, "ต้องมี expect")
    if (t.hidden !== undefined && typeof t.hidden !== "boolean") c.add(`${p}.hidden`, "hidden ต้องเป็น true หรือ false")
    return {
      id,
      label: text(t.label),
      stdin: typeof t.stdin === "string" ? t.stdin : "",
      expect: typeof t.expect === "string" ? t.expect : "",
      hidden: t.hidden === true,
    }
  })
}

const HINT_KEYS = ["id", "label", "match", "absent", "special", "rubric"]

function parseHints(raw: unknown, c: Collector): LabHint[] {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) {
    c.add("hints", "hints ต้องเป็นรายการ")
    return []
  }
  const ids = new Set<string>()
  const hints: LabHint[] = []
  raw.forEach((h, i) => {
    const path = `hints[${i}]`
    if (!isObject(h)) {
      c.add(path, "hint ต้องเป็น object")
      return
    }
    const id = c.id(h.id, ids, `${path}.id`)
    const label = text(h.label)
    if (!label) c.add(`${path}.label`, "ต้องมี label")
    for (const key of Object.keys(h)) {
      if (!HINT_KEYS.includes(key)) c.add(`${path}.${key}`, `hint ไม่รู้จัก key "${key}"`)
    }
    // Checked against the rubric's ids in parseLabPackJson, once the rubric is read.
    const link = typeof h.rubric === "string" ? { rubric: h.rubric } : {}
    const kinds = (["match", "absent", "special"] as const).filter((k) => k in h)
    if (kinds.length !== 1) {
      c.add(path, "hint ต้องมี match, absent หรือ special อย่างใดอย่างหนึ่ง")
      return
    }
    const kind = kinds[0]
    const value = h[kind]
    if (kind === "special") {
      if (value !== "no-tail-comment") c.add(`${path}.special`, 'special มีแค่ "no-tail-comment"')
      else hints.push({ id, label, rule: { special: value }, ...link })
      return
    }
    if (typeof value !== "string" || !value) {
      c.add(`${path}.${kind}`, `${kind} ต้องเป็น regex`)
      return
    }
    try {
      new RegExp(value)
    } catch (e) {
      c.add(`${path}.${kind}`, `regex ใช้ไม่ได้: ${(e as Error).message}`)
      return
    }
    hints.push({ id, label, rule: kind === "match" ? { match: value } : { absent: value }, ...link })
  })
  return hints
}

function parseRubric(raw: unknown, steps: LabStep[], github: boolean, c: Collector): RubricItem[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    c.add("rubric", "rubric ต้องมีอย่างน้อย 1 ข้อ")
    return []
  }
  const ids = new Set<string>()
  return raw.map((r, i) => {
    const path = `rubric[${i}]`
    if (!isObject(r)) {
      c.add(path, "ข้อ rubric ต้องเป็น object")
      return { id: "", label: "", max: 0, auto: null, manual: null }
    }
    const id = c.id(r.id, ids, `${path}.id`)
    const label = text(r.label)
    if (!label) c.add(`${path}.label`, "ต้องมี label")
    const max = isPositive(r.max) ? r.max : 0
    if (!max) c.add(`${path}.max`, "max ต้องเป็นจำนวนบวก")
    const auto = r.auto === undefined ? null : parseAuto(r.auto, `${path}.auto`, steps, github, c)
    let manual: RubricItem["manual"] = null
    if (r.manual !== undefined) {
      if (isObject(r.manual) && isPositive(r.manual.points)) manual = { points: r.manual.points, label: text(r.manual.label) }
      else c.add(`${path}.manual.points`, "manual.points ต้องเป็นจำนวนบวก")
    }
    if (!auto && !manual && r.auto === undefined && r.manual === undefined) c.add(path, "ข้อ rubric ต้องมี auto หรือ manual")
    const points = (auto?.points ?? 0) + (manual?.points ?? 0)
    if (max && points > max + 1e-9) c.add(path, `คะแนน auto + manual (${points}) เกิน max (${max})`)
    return { id, label, max, auto, manual }
  })
}

function parseAuto(raw: unknown, path: string, steps: LabStep[], github: boolean, c: Collector): RubricItem["auto"] {
  if (!isObject(raw)) {
    c.add(path, "auto ต้องเป็น object { points, all }")
    return null
  }
  const points = isPositive(raw.points) ? raw.points : 0
  if (!points) c.add(`${path}.points`, "auto.points ต้องเป็นจำนวนบวก")
  const all = isStringList(raw.all) ? raw.all : []
  if (!all.length) c.add(`${path}.all`, "auto.all ต้องเป็นรายการเงื่อนไขอย่างน้อย 1 ข้อ")
  all.forEach((cond, k) => {
    const err = conditionError(cond, steps, { github })
    if (err) c.add(`${path}.all[${k}]`, err)
  })
  const mode = raw.mode ?? "all"
  if (mode !== "all" && mode !== "ratio") c.add(`${path}.mode`, 'mode ต้องเป็น "all" หรือ "ratio"')
  else if (mode === "ratio" && (all.length !== 1 || parseCondition(all[0])?.kind !== "pass")) {
    c.add(`${path}.mode`, 'mode "ratio" ใช้ได้เมื่อ all มีเงื่อนไข pass(...) ข้อเดียว')
  }
  return { points, label: text(raw.label), all, mode: mode === "ratio" ? "ratio" : "all" }
}

const PENALTY_KEYS = ["id", "label", "when", "percent"]

function parsePenalties(raw: unknown, steps: LabStep[], c: Collector): PackPenalty[] {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) {
    c.add("penalties", "penalties ต้องเป็นรายการ [{ id, label, when, percent }]")
    return []
  }
  const ids = new Set<string>()
  const penalties: PackPenalty[] = []
  raw.forEach((p, i) => {
    const path = `penalties[${i}]`
    if (!isObject(p)) {
      c.add(path, "penalty ต้องเป็น object { id, label, when, percent }")
      return
    }
    for (const key of Object.keys(p)) {
      if (!PENALTY_KEYS.includes(key)) c.add(`${path}.${key}`, `penalty ไม่รู้จัก key "${key}"`)
    }
    const id = c.id(p.id, ids, `${path}.id`)
    const label = text(p.label)
    if (!label) c.add(`${path}.label`, "ต้องมี label")
    const when = typeof p.when === "string" ? p.when : ""
    const err = when ? conditionError(when, steps, { github: false, penalty: true }) : "when ต้องเป็นเงื่อนไขแบบเดียวกับใน rubric"
    if (err) c.add(`${path}.when`, err)
    const percent = p.percent
    if (!isPositive(percent) || percent > 100) c.add(`${path}.percent`, "percent ต้องมากกว่า 0 และไม่เกิน 100")
    penalties.push({ id, label, when, percent: isPositive(percent) ? percent : 0 })
  })
  return penalties
}

// ── The zip ───────────────────────────────────────────────────────────────────
/** Unpacked bytes a pack may hold — a zip that claims more is refused before inflating. */
const UNZIPPED_LIMIT = 50 * 1024 * 1024
const EXPECTED = "fixtures/expected.json"

export function parseLabPack(zip: Uint8Array): LabPackResult {
  let entries: Record<string, Uint8Array>
  try {
    let total = 0
    entries = unzipSync(zip, {
      filter: (f) => {
        total += f.originalSize
        if (total > UNZIPPED_LIMIT) throw new Error("too big")
        return !f.name.endsWith("/")
      },
    })
  } catch (e) {
    const big = e instanceof Error && e.message === "too big"
    return { ok: false, errors: [{ path: "", message: big ? "ไฟล์ใน zip รวมกันเกิน 50 MB" : "ไฟล์ต้องเป็น zip" }] }
  }

  // pack.json at the root, or in the folder the instructor zipped (lab1/v1/pack.json).
  const root = Object.keys(entries)
    .filter((n) => n === "pack.json" || n.endsWith("/pack.json"))
    .sort((a, b) => a.split("/").length - b.split("/").length)[0]
  if (root === undefined) return { ok: false, errors: [{ path: "pack.json", message: "ไม่พบ pack.json" }] }
  const prefix = root.slice(0, -"pack.json".length)
  const files = new Map<string, Uint8Array>()
  for (const [name, bytes] of Object.entries(entries)) {
    if (name.startsWith(prefix) && name !== root) files.set(name.slice(prefix.length), bytes)
  }

  let json: unknown
  try {
    json = JSON.parse(strFromU8(entries[root]).replace(/^﻿/, ""))
  } catch (e) {
    return { ok: false, errors: [{ path: "pack.json", message: `JSON ใช้ไม่ได้: ${(e as Error).message}` }] }
  }
  const parsed = parseLabPackJson(json)
  if (!parsed.ok) return parsed
  const { pack } = parsed
  const c = new Collector()
  const studentNames = pack.files.map((f) => f.name)

  const overlay: Record<string, Uint8Array> = {}
  for (const [name, bytes] of [...files].sort(([a], [b]) => a.localeCompare(b))) {
    if (!name.startsWith("overlay/")) continue
    const rel = name.slice("overlay/".length)
    if (!isJobFileName(rel)) c.add(name, "ชื่อไฟล์ใน overlay ต้องเป็น path แบบ relative ไม่มี .. และไม่อยู่ใน .grader/")
    else if (studentNames.includes(rel)) c.add(name, `overlay ต้องไม่มีไฟล์ชื่อเดียวกับที่นักศึกษาส่ง ("${rel}")`)
    else overlay[rel] = bytes
  }

  const fixtures = pack.github ? readRepositoryFixtures(files, c) : readFixtures(files, studentNames, c)
  if (c.errors.length) return { ok: false, errors: c.errors }
  return { ok: true, pack, overlay, fixtures, notices: parsed.notices }
}

type FixtureGroup = Record<string, Uint8Array>

/**
 * Each fixture checked against expected.json: `toFiles` turns its group
 * (fixtures/<name> = key "", or fixtures/<name>/<path>) into what is checked,
 * or null after adding its error.
 */
function readFixtureGroups(
  files: Map<string, Uint8Array>,
  c: Collector,
  toFiles: (group: FixtureGroup, path: string) => Record<string, Uint8Array> | null
): LabFixture[] {
  const expectedBytes = files.get(EXPECTED)
  const groups = new Map<string, FixtureGroup>()
  for (const [name, bytes] of files) {
    if (!name.startsWith("fixtures/") || name === EXPECTED) continue
    const rest = name.slice("fixtures/".length)
    const slash = rest.indexOf("/")
    const fixture = slash < 0 ? rest : rest.slice(0, slash)
    const group = groups.get(fixture) ?? {}
    group[slash < 0 ? "" : rest.slice(slash + 1)] = bytes
    groups.set(fixture, group)
  }
  if (!expectedBytes || groups.size === 0) {
    c.add(EXPECTED, "ต้องมี fixtures/expected.json และ fixture อย่างน้อย 1 ไฟล์")
    return []
  }
  let expected: unknown
  try {
    expected = JSON.parse(strFromU8(expectedBytes).replace(/^\uFEFF/, ""))
  } catch (e) {
    c.add(EXPECTED, `JSON ใช้ไม่ได้: ${(e as Error).message}`)
    return []
  }
  if (!isObject(expected) || !Object.values(expected).every(isObject)) {
    c.add(EXPECTED, 'expected.json ต้องเป็น { "<fixture>": { "<path>": ค่าที่ต้องได้ } }')
    return []
  }

  const fixtures: LabFixture[] = []
  for (const name of [...groups.keys()].sort()) {
    const path = `fixtures/${name}`
    if (!(name in expected)) {
      c.add(path, "fixture นี้ไม่มีใน expected.json")
      continue
    }
    const submitted = toFiles(groups.get(name)!, path)
    if (submitted) fixtures.push({ name, files: submitted, expected: expected[name] as Record<string, unknown> })
  }
  for (const name of Object.keys(expected)) {
    if (!groups.has(name)) c.add(EXPECTED, `ไม่พบ fixture "${name}"`)
  }
  return fixtures
}

/** An upload pack's fixtures: fixtures/<name> (one file) or fixtures/<name>/<the pack's files>. */
function readFixtures(files: Map<string, Uint8Array>, studentNames: string[], c: Collector): LabFixture[] {
  return readFixtureGroups(files, c, (group, path) => {
    if ("" in group) {
      if (studentNames.length !== 1) {
        c.add(path, `pack นี้รับหลายไฟล์ fixture ต้องเป็นโฟลเดอร์ที่มี ${studentNames.join(", ")}`)
        return null
      }
      return { [studentNames[0]]: group[""] }
    }
    const names = Object.keys(group).sort()
    if (names.join("\n") !== [...studentNames].sort().join("\n")) {
      c.add(path, `fixture แบบโฟลเดอร์ต้องมีไฟล์ตรงกับ files ของ pack: ${studentNames.join(", ")}`)
      return null
    }
    return group
  })
}

/** A GitHub pack's fixtures (#215): each a repository-shaped folder, checked like a Team's commit. */
function readRepositoryFixtures(files: Map<string, Uint8Array>, c: Collector): LabFixture[] {
  return readFixtureGroups(files, c, (group, path) => {
    if ("" in group) {
      c.add(path, "pack แบบ github: fixture ต้องเป็นโฟลเดอร์ที่มีหน้าตาเหมือน repository")
      return null
    }
    return group
  })
}
