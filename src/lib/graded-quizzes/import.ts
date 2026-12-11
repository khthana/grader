// Graded Quiz import (ADR 0014, #135): the one parser that turns a format 2
// JSON file into a Graded Quiz draft. Import, re-import and preview all go
// through it — routes never validate the raw body themselves. It checks the
// file against the course's language: programs to verify (trace, mcq
// `verify`) are C++ only (ADR 0015). Every problem is reported at once, each
// with the JSON path it was found at. Pure: no DB, no I/O.

import { supportsQuizVerifier } from "@/lib/languages"
import { isGradedQuizKind, kindRules, parseKind, type GradedQuizKind } from "./kind"

export interface GradedChoice {
  /** The file's letter — stable whatever order a Student is shown. */
  id: string
  text: string
  correct: boolean
}

export type McqVerify =
  | { compile: "ok" }
  | { compile: "error"; errorContains: string }
  | { stdout: string }

export interface TraceVariant {
  id: string
  code: string
  stdin: string
  expected: string
}

export interface TraceScoring {
  mode: "lcs" | "exact"
  floor: number
  round: number
}

export interface FillBlank {
  id: string
  kind: "select" | "text"
  options: string[]
  answers: string[]
  ignoreSpaces: boolean
  points: number
}

export interface RubricItem {
  id: string
  text: string
  points: number
}

interface QuestionBase {
  id: string
  points: number
  prompt: string
  topic: string
  code: string | null
  feedback: string
}

export type GradedQuestion =
  | (QuestionBase & { type: "mcq"; choices: GradedChoice[]; verify: McqVerify | null })
  | (QuestionBase & { type: "trace"; scoring: TraceScoring; variants: TraceVariant[] })
  | (QuestionBase & { type: "fill"; template: string; blanks: FillBlank[] })
  | (QuestionBase & {
      type: "short"
      maxChars: number | null
      rubric: RubricItem[]
      sample: string
      /**
       * Not scored at all (#195): set by the parser on a kind whose short answers
       * aren't scored (`kindRules`, the Exit Ticket), with `points` 0 whatever the
       * file says. Absent = scored and reviewed as usual.
       */
      notScored?: true
    })

export type GradedQuestionType = GradedQuestion["type"]

export interface GradedQuizSection {
  /** "" for a file written with `questions` (no sections). */
  id: string
  title: string
  questions: GradedQuestion[]
}

export interface GradedQuizContent {
  key: string
  /**
   * The file's kind (#194), set by the parser on every new import. A stored
   * Version from before kinds has none, so code reading a saved Graded Quiz
   * takes its kind from the record (`GradedQuizRecord.kind`), not from here.
   */
  kind?: GradedQuizKind
  title: string
  description: string
  timeLimitMin: number
  language: { id: string; flags: string } | null
  shuffle: { sections: boolean; questions: boolean; choices: boolean }
  sections: GradedQuizSection[]
  maxScore: number
  /** Has a program for the Verifier to check (a trace, or an mcq `verify`). */
  needsVerify: boolean
}

export interface GradedQuizImportError {
  /** JSON path into the file, e.g. `sections[1].questions[0].choices`; "" = the file. */
  path: string
  message: string
}

export type GradedQuizImportResult =
  | { ok: true; quiz: GradedQuizContent; notices: string[] }
  | { ok: false; errors: GradedQuizImportError[] }

const QUESTION_TYPES = ["mcq", "trace", "fill", "short"] as const
const DEFAULT_SHUFFLE = { sections: false, questions: false, choices: true }
const DEFAULT_SCORING: TraceScoring = { mode: "lcs", floor: 0.5, round: 0.5 }
const MAX_TIME_LIMIT_MIN = 600

type Obj = Record<string, unknown>
const isObject = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v)
const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "")
const isPoints = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0
/** Points are added in hundredths so 0.5 + 0.25 + 0.25 is exactly 1. */
const cents = (n: number) => Math.round(n * 100)
const sumPoints = (ns: number[]) => ns.reduce((s, n) => s + cents(n), 0) / 100
const sameTotal = (parts: number[], total: number) => cents(sumPoints(parts)) === cents(total)

class Collector {
  errors: GradedQuizImportError[] = []
  add(path: string, message: string) {
    this.errors.push({ path, message })
  }
}

export function parseGradedQuizImport(
  input: unknown,
  course: { language: string }
): GradedQuizImportResult {
  if (!isObject(input)) return { ok: false, errors: [{ path: "", message: "ไฟล์ต้องเป็น JSON object" }] }
  const c = new Collector()

  if (input.format !== 2) c.add("format", "ต้องเป็น format 2 (ใส่ \"format\": 2)")

  if (input.kind === "pretest" || input.kind === "posttest") {
    c.add("kind", "Pre-test / Post-test ให้นำเข้าที่หน้า \"Pre/Post-test\" — หน้านี้รับ kind \"quiz\", \"exit\" หรือ \"check\"")
  } else if (!isGradedQuizKind(input.kind)) {
    c.add("kind", "kind ต้องเป็น \"quiz\", \"exit\" (Exit Ticket) หรือ \"check\" (Milestone Check)")
  }

  const key = text(input.key)
  if (!key) c.add("key", "ต้องมี key")
  const title = text(input.title)
  if (!title) c.add("title", "ต้องมี title")

  if (input.dontKnow !== undefined && input.dontKnow !== null) {
    c.add("dontKnow", "Quiz มีคะแนน จึงไม่มีตัวเลือก \"ไม่ทราบ\" (ใส่ null หรือไม่ใส่)")
  }

  const timeLimitMin = input.timeLimitMin
  const timeOk =
    typeof timeLimitMin === "number" && Number.isInteger(timeLimitMin) && timeLimitMin >= 1 && timeLimitMin <= MAX_TIME_LIMIT_MIN
  if (!timeOk) c.add("timeLimitMin", `timeLimitMin ต้องเป็นจำนวนเต็มนาที 1–${MAX_TIME_LIMIT_MIN}`)

  const language = parseLanguage(input.language, course.language, c)
  const shuffle = parseShuffle(input.shuffle, c)
  const parsedSections = parseSections(input, course.language, c)
  const kind = parseKind(input.kind)
  const sections = kindRules(kind).scoresShortAnswers ? parsedSections : withShortsNotScored(parsedSections)

  const notices: string[] = []
  if (Array.isArray(input.background) && input.background.length > 0) {
    notices.push(`ข้ามส่วน background (แบบสำรวจไม่คิดคะแนน) ${input.background.length} ข้อ`)
  }
  if (shuffle.sections) notices.push("ไม่สุ่มลำดับตอน (shuffle.sections) — ตอนเรียงตามไฟล์เสมอ")

  const questions = sections.flatMap((s) => s.questions)
  const needsVerify = questions.some((q) => q.type === "trace" || (q.type === "mcq" && q.verify !== null))
  if (needsVerify && input.language === undefined) {
    c.add("language", "มีโปรแกรมให้ verify ต้องระบุ language (id และ flags)")
  }

  if (c.errors.length > 0) return { ok: false, errors: c.errors }
  return {
    ok: true,
    notices,
    quiz: {
      key,
      kind,
      title,
      description: text(input.description),
      timeLimitMin: timeLimitMin as number,
      language,
      shuffle,
      sections,
      maxScore: sumPoints(questions.map((q) => q.points)),
      needsVerify,
    },
  }
}

/** Every short question not scored, 0 points (#195) — the file's points are ignored. */
const withShortsNotScored = (sections: GradedQuizSection[]): GradedQuizSection[] =>
  sections.map((s) => ({
    ...s,
    questions: s.questions.map((q) => (q.type === "short" ? { ...q, points: 0, notScored: true as const } : q)),
  }))

function parseLanguage(value: unknown, courseLanguage: string, c: Collector) {
  if (value === undefined || value === null) return null
  if (!isObject(value)) {
    c.add("language", "language ต้องเป็น { id, flags }")
    return null
  }
  const id = text(value.id)
  if (id !== courseLanguage) {
    c.add("language.id", `language.id ต้องตรงกับภาษาของรายวิชา (${courseLanguage})`)
  }
  if (value.flags !== undefined && typeof value.flags !== "string") {
    c.add("language.flags", "language.flags ต้องเป็นข้อความ")
  }
  return { id, flags: text(value.flags) }
}

function parseShuffle(value: unknown, c: Collector) {
  if (value === undefined) return { ...DEFAULT_SHUFFLE }
  if (!isObject(value)) {
    c.add("shuffle", "shuffle ต้องเป็น { sections, questions, choices }")
    return { ...DEFAULT_SHUFFLE }
  }
  const shuffle = { ...DEFAULT_SHUFFLE }
  for (const k of ["sections", "questions", "choices"] as const) {
    if (value[k] === undefined) continue
    if (typeof value[k] !== "boolean") c.add(`shuffle.${k}`, `shuffle.${k} ต้องเป็น true/false`)
    else shuffle[k] = value[k]
  }
  return shuffle
}

function parseSections(input: Obj, courseLanguage: string, c: Collector): GradedQuizSection[] {
  const hasSections = input.sections !== undefined
  const hasQuestions = input.questions !== undefined
  if (hasSections && hasQuestions) {
    c.add("sections", "ใส่ได้อย่างใดอย่างหนึ่ง: sections หรือ questions")
    return []
  }
  const ids = new Set<string>()

  if (!hasSections) {
    if (!Array.isArray(input.questions) || input.questions.length === 0) {
      c.add("questions", "ต้องมี sections หรือ questions อย่างน้อย 1 ข้อ")
      return []
    }
    return [{ id: "", title: "", questions: parseQuestions(input.questions, "questions", courseLanguage, ids, c) }]
  }

  if (!Array.isArray(input.sections) || input.sections.length === 0) {
    c.add("sections", "sections ต้องมีอย่างน้อย 1 ตอน")
    return []
  }
  const sectionIds = new Set<string>()
  return input.sections.map((raw, i) => {
    const path = `sections[${i}]`
    if (!isObject(raw)) {
      c.add(path, "ตอนต้องเป็น object")
      return { id: "", title: "", questions: [] }
    }
    const id = text(raw.id)
    if (!id) c.add(`${path}.id`, "ตอนต้องมี id")
    else if (sectionIds.has(id)) c.add(`${path}.id`, `id ตอน "${id}" ซ้ำ`)
    sectionIds.add(id)
    if (!Array.isArray(raw.questions) || raw.questions.length === 0) {
      c.add(`${path}.questions`, "ตอนต้องมีคำถามอย่างน้อย 1 ข้อ")
      return { id, title: text(raw.title), questions: [] }
    }
    return { id, title: text(raw.title), questions: parseQuestions(raw.questions, `${path}.questions`, courseLanguage, ids, c) }
  })
}

function parseQuestions(
  raws: unknown[],
  path: string,
  courseLanguage: string,
  ids: Set<string>,
  c: Collector
): GradedQuestion[] {
  const out: GradedQuestion[] = []
  raws.forEach((raw, i) => {
    const q = parseQuestion(raw, `${path}[${i}]`, courseLanguage, ids, c)
    if (q) out.push(q)
  })
  return out
}

function parseQuestion(
  raw: unknown,
  path: string,
  courseLanguage: string,
  ids: Set<string>,
  c: Collector
): GradedQuestion | null {
  if (!isObject(raw)) {
    c.add(path, "คำถามต้องเป็น object")
    return null
  }
  const before = c.errors.length
  const id = text(raw.id)
  if (!id) c.add(`${path}.id`, "คำถามต้องมี id")
  else if (ids.has(id)) c.add(`${path}.id`, `id "${id}" ซ้ำกับข้ออื่น`)
  ids.add(id)

  const type = raw.type
  if (!(QUESTION_TYPES as readonly unknown[]).includes(type)) {
    c.add(`${path}.type`, "type ต้องเป็น mcq, trace, fill หรือ short")
    return null
  }
  const points = raw.points
  if (!isPoints(points)) c.add(`${path}.points`, "points ต้องเป็นจำนวนบวก")
  const prompt = text(raw.prompt)
  if (!prompt) c.add(`${path}.prompt`, "ต้องมี prompt")

  const base: QuestionBase = {
    id,
    points: isPoints(points) ? points : 0,
    prompt,
    topic: text(raw.topic),
    code: typeof raw.code === "string" && raw.code.trim() ? raw.code : null,
    feedback: text(raw.feedback),
  }

  let question: GradedQuestion | null
  switch (type as GradedQuestionType) {
    case "mcq":
      question = parseMcq(raw, base, path, courseLanguage, c)
      break
    case "trace":
      question = parseTrace(raw, base, path, courseLanguage, c)
      break
    case "fill":
      question = parseFill(raw, base, path, isPoints(points), c)
      break
    case "short":
      question = parseShort(raw, base, path, isPoints(points), c)
      break
  }
  return c.errors.length === before ? question : null
}

function parseMcq(raw: Obj, base: QuestionBase, path: string, courseLanguage: string, c: Collector): GradedQuestion {
  const choices: GradedChoice[] = []
  if (!Array.isArray(raw.choices) || raw.choices.length < 2) {
    c.add(`${path}.choices`, "mcq ต้องมีตัวเลือกอย่างน้อย 2 ข้อ")
  } else {
    const letters = new Set<string>()
    raw.choices.forEach((ch, j) => {
      const cp = `${path}.choices[${j}]`
      if (!isObject(ch)) return c.add(cp, "ตัวเลือกต้องเป็น object")
      const letter = text(ch.letter)
      const choiceText = text(ch.text)
      if (!letter) c.add(`${cp}.letter`, "ตัวเลือกต้องมี letter")
      else if (letters.has(letter)) c.add(`${cp}.letter`, `letter "${letter}" ซ้ำ`)
      letters.add(letter)
      if (!choiceText) c.add(`${cp}.text`, "ตัวเลือกต้องมี text")
      choices.push({ id: letter, text: choiceText, correct: ch.correct === true })
    })
    const correct = choices.filter((ch) => ch.correct).length
    if (correct !== 1) c.add(`${path}.choices`, `ต้องมีคำตอบที่ถูก 1 ข้อพอดี (พบ ${correct})`)
  }
  return { ...base, type: "mcq", choices, verify: parseVerify(raw.verify, base, path, courseLanguage, c) }
}

function parseVerify(
  value: unknown,
  base: QuestionBase,
  path: string,
  courseLanguage: string,
  c: Collector
): McqVerify | null {
  if (value === undefined || value === null) return null
  const vp = `${path}.verify`
  if (!supportsQuizVerifier(courseLanguage)) {
    c.add(vp, "verify ใช้ได้เฉพาะรายวิชา C++")
    return null
  }
  if (!base.code) c.add(`${path}.code`, "ข้อที่มี verify ต้องมี code")
  if (!isObject(value)) {
    c.add(vp, "verify ต้องเป็น object")
    return null
  }
  if (value.compile === "ok") return { compile: "ok" }
  if (value.compile === "error") {
    const errorContains = text(value.errorContains)
    if (!errorContains) c.add(`${vp}.errorContains`, "compile error ต้องระบุ errorContains")
    return { compile: "error", errorContains }
  }
  if (typeof value.stdout === "string") return { stdout: value.stdout }
  c.add(vp, "verify ต้องเป็น { compile: \"ok\" }, { compile: \"error\", errorContains } หรือ { stdout }")
  return null
}

function parseTrace(raw: Obj, base: QuestionBase, path: string, courseLanguage: string, c: Collector): GradedQuestion {
  const question = { ...base, code: null, type: "trace" as const, scoring: parseScoring(raw.scoring, path, c) }
  if (!supportsQuizVerifier(courseLanguage)) {
    c.add(path, "ข้อ trace ใช้ได้เฉพาะรายวิชา C++ (ต้อง verify ผลลัพธ์)")
    return { ...question, variants: [] }
  }
  const hasVariants = raw.variants !== undefined
  const hasSingle = raw.code !== undefined || raw.expected !== undefined
  if (hasVariants && hasSingle) {
    c.add(path, "ใส่ได้อย่างใดอย่างหนึ่ง: variants หรือ code + expected")
    return { ...question, variants: [] }
  }
  if (!hasVariants) {
    if (typeof raw.code !== "string" || !raw.code.trim() || typeof raw.expected !== "string") {
      c.add(path, "ข้อ trace ต้องมี variants หรือ code + expected")
      return { ...question, variants: [] }
    }
    return { ...question, variants: [{ id: "v1", code: raw.code, stdin: stdinOf(raw.stdin), expected: raw.expected }] }
  }
  if (!Array.isArray(raw.variants) || raw.variants.length === 0) {
    c.add(`${path}.variants`, "variants ต้องมีอย่างน้อย 1 ชุด")
    return { ...question, variants: [] }
  }
  const variantIds = new Set<string>()
  const variants: TraceVariant[] = []
  raw.variants.forEach((v, j) => {
    const vp = `${path}.variants[${j}]`
    if (!isObject(v)) return c.add(vp, "variant ต้องเป็น object")
    const id = text(v.id)
    if (!id) c.add(`${vp}.id`, "variant ต้องมี id")
    else if (variantIds.has(id)) c.add(`${vp}.id`, `variant id "${id}" ซ้ำ`)
    variantIds.add(id)
    if (typeof v.code !== "string" || !v.code.trim()) c.add(`${vp}.code`, "variant ต้องมี code")
    if (typeof v.expected !== "string") c.add(`${vp}.expected`, "variant ต้องมี expected")
    variants.push({ id, code: String(v.code ?? ""), stdin: stdinOf(v.stdin), expected: String(v.expected ?? "") })
  })
  return { ...question, variants }
}

const stdinOf = (v: unknown) => (typeof v === "string" ? v : "")

function parseScoring(value: unknown, path: string, c: Collector): TraceScoring {
  if (value === undefined) return { ...DEFAULT_SCORING }
  const sp = `${path}.scoring`
  if (!isObject(value)) {
    c.add(sp, "scoring ต้องเป็น { mode, floor, round }")
    return { ...DEFAULT_SCORING }
  }
  const scoring = { ...DEFAULT_SCORING }
  if (value.mode !== undefined) {
    if (value.mode === "lcs" || value.mode === "exact") scoring.mode = value.mode
    else c.add(`${sp}.mode`, "scoring.mode ต้องเป็น lcs หรือ exact")
  }
  if (value.floor !== undefined) {
    const floor = value.floor
    if (typeof floor === "number" && floor >= 0 && floor < 1) scoring.floor = floor
    else c.add(`${sp}.floor`, "scoring.floor ต้องอยู่ในช่วง 0 ถึงน้อยกว่า 1")
  }
  if (value.round !== undefined) {
    if (isPoints(value.round)) scoring.round = value.round
    else c.add(`${sp}.round`, "scoring.round ต้องเป็นจำนวนบวก")
  }
  return scoring
}

const PLACEHOLDER = /\[\[([^\]]+)\]\]/g

function parseFill(raw: Obj, base: QuestionBase, path: string, pointsOk: boolean, c: Collector): GradedQuestion {
  const template = typeof raw.template === "string" ? raw.template : ""
  if (!template.trim()) c.add(`${path}.template`, "ข้อ fill ต้องมี template")
  const blanks: FillBlank[] = []
  if (!Array.isArray(raw.blanks) || raw.blanks.length === 0) {
    c.add(`${path}.blanks`, "ข้อ fill ต้องมี blanks อย่างน้อย 1 ช่อง")
    return { ...base, type: "fill", template, blanks }
  }
  const blankIds = new Set<string>()
  raw.blanks.forEach((b, j) => {
    const bp = `${path}.blanks[${j}]`
    if (!isObject(b)) return c.add(bp, "blank ต้องเป็น object")
    const id = text(b.id)
    if (!id) c.add(`${bp}.id`, "blank ต้องมี id")
    else if (blankIds.has(id)) c.add(`${bp}.id`, `blank id "${id}" ซ้ำ`)
    blankIds.add(id)
    const kind = b.kind
    if (kind !== "select" && kind !== "text") c.add(`${bp}.kind`, "kind ต้องเป็น select หรือ text")
    const options = Array.isArray(b.options) ? b.options.filter((o): o is string => typeof o === "string") : []
    if (kind === "select" && options.length < 2) c.add(`${bp}.options`, "select ต้องมี options อย่างน้อย 2 ตัวเลือก")
    const answers = (Array.isArray(b.answer) ? b.answer : [b.answer]).filter(
      (a): a is string => typeof a === "string" && a.trim() !== ""
    )
    if (answers.length === 0) c.add(`${bp}.answer`, "blank ต้องมี answer")
    else if (kind === "select" && answers.some((a) => !options.includes(a))) {
      c.add(`${bp}.answer`, "answer ของ select ต้องเป็นหนึ่งใน options")
    }
    if (!isPoints(b.points)) c.add(`${bp}.points`, "points ต้องเป็นจำนวนบวก")
    blanks.push({
      id,
      kind: kind === "select" ? "select" : "text",
      options: kind === "select" ? options : [],
      answers,
      ignoreSpaces: b.ignoreSpaces === true,
      points: isPoints(b.points) ? b.points : 0,
    })
  })

  const placeholders = [...template.matchAll(PLACEHOLDER)].map((m) => m[1].trim())
  const missing = [...blankIds].filter((id) => !placeholders.includes(id))
  const unknown = placeholders.filter((id) => !blankIds.has(id))
  const repeated = placeholders.filter((id, i) => placeholders.indexOf(id) !== i)
  if (missing.length || unknown.length || repeated.length) {
    const parts = [
      missing.length ? `ไม่มีใน template: ${missing.join(", ")}` : "",
      unknown.length ? `ไม่มี blank: ${unknown.join(", ")}` : "",
      repeated.length ? `ซ้ำใน template: ${repeated.join(", ")}` : "",
    ].filter(Boolean)
    c.add(`${path}.blanks`, `blanks ต้องตรงกับ [[id]] ใน template ช่องละครั้ง (${parts.join("; ")})`)
  }
  if (pointsOk && blanks.every((b) => b.points > 0) && !sameTotal(blanks.map((b) => b.points), base.points)) {
    c.add(`${path}.blanks`, `คะแนนของ blanks รวม ${sumPoints(blanks.map((b) => b.points))} ไม่เท่ากับ points (${base.points})`)
  }
  return { ...base, type: "fill", template, blanks }
}

function parseShort(raw: Obj, base: QuestionBase, path: string, pointsOk: boolean, c: Collector): GradedQuestion {
  let maxChars: number | null = null
  if (raw.maxChars !== undefined) {
    if (typeof raw.maxChars === "number" && Number.isInteger(raw.maxChars) && raw.maxChars > 0) maxChars = raw.maxChars
    else c.add(`${path}.maxChars`, "maxChars ต้องเป็นจำนวนเต็มบวก")
  }
  const rubric: RubricItem[] = []
  if (!Array.isArray(raw.rubric) || raw.rubric.length === 0) {
    c.add(`${path}.rubric`, "ข้อ short ต้องมี rubric อย่างน้อย 1 ข้อ")
    return { ...base, type: "short", maxChars, rubric, sample: text(raw.sample) }
  }
  const rubricIds = new Set<string>()
  raw.rubric.forEach((r, j) => {
    const rp = `${path}.rubric[${j}]`
    if (!isObject(r)) return c.add(rp, "rubric ต้องเป็น object")
    const id = text(r.id)
    if (!id) c.add(`${rp}.id`, "rubric ต้องมี id")
    else if (rubricIds.has(id)) c.add(`${rp}.id`, `rubric id "${id}" ซ้ำ`)
    rubricIds.add(id)
    if (!text(r.text)) c.add(`${rp}.text`, "rubric ต้องมี text")
    if (!isPoints(r.points)) c.add(`${rp}.points`, "points ต้องเป็นจำนวนบวก")
    rubric.push({ id, text: text(r.text), points: isPoints(r.points) ? r.points : 0 })
  })
  if (pointsOk && rubric.every((r) => r.points > 0) && !sameTotal(rubric.map((r) => r.points), base.points)) {
    c.add(`${path}.rubric`, `คะแนนของ rubric รวม ${sumPoints(rubric.map((r) => r.points))} ไม่เท่ากับ points (${base.points})`)
  }
  return { ...base, type: "short", maxChars, rubric, sample: text(raw.sample) }
}
