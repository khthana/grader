// Shape comparison (ADR 0014, #144): once a Student has started a Graded Quiz,
// a re-import may change only how it is graded — never what a Student was
// asked. Every field of the file is either **shape** (what a Student saw:
// question ids and order, sections, type, prompt, choices and their text,
// Variant ids, code / stdin, blank ids / kinds / options) or **grading** (the
// correct choice, accepted answers, `expected`, points, scoring, feedback,
// rubric, sample, ignoreSpaces, verify). `FIELD_ROLES` is that list; a test
// walks a parsed file so a new field can't go unclassified. Pure, client-safe.
import type { GradedQuestion, GradedQuestionType, GradedQuizContent } from "./import"

type Role = "shape" | "grading"

export const FIELD_ROLES = {
  question: { id: "shape", type: "shape", topic: "shape", prompt: "shape", code: "shape", points: "grading", feedback: "grading" },
  mcq: { choices: "shape", verify: "grading" },
  trace: { variants: "shape", scoring: "grading" },
  fill: { template: "shape", blanks: "shape" },
  short: { maxChars: "shape", rubric: "grading", sample: "grading" },
  // Inside a list the list itself is shape (count, order, ids) and each item's fields say the rest.
  choice: { id: "shape", text: "shape", correct: "grading" },
  variant: { id: "shape", code: "shape", stdin: "shape", expected: "grading" },
  blank: { id: "shape", kind: "shape", options: "shape", answers: "grading", ignoreSpaces: "grading", points: "grading" },
} as const satisfies Record<string, Record<string, Role>>

const NESTED = { choices: "choice", variants: "variant", blanks: "blank" } as const

function pickShape(item: object, roles: Record<string, Role>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(item)) {
    // Fails closed: a field nobody classified counts as shape, so it can't slip past a lock.
    if (roles[key] === "grading") continue
    const nested = NESTED[key as keyof typeof NESTED]
    out[key] = nested && Array.isArray(value) ? value.map((v: object) => pickShape(v, FIELD_ROLES[nested])) : value
  }
  return out
}

/** The shape fields of one question — what a Student saw of it. */
function questionShape(q: GradedQuestion): Record<string, unknown> {
  return pickShape(q, { ...FIELD_ROLES.question, ...FIELD_ROLES[q.type as GradedQuestionType] })
}

/** JSON with object keys sorted — JSONB hands keys back in its own order, so compare stored content through this. */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(",")}}`
  }
  return JSON.stringify(v)
}

const SHAPE_LABELS: Record<string, string> = {
  type: "ประเภท",
  topic: "หัวข้อ",
  prompt: "ข้อความคำถาม",
  code: "โค้ด",
  choices: "ตัวเลือก",
  variants: "variant / โค้ด / stdin",
  template: "template",
  blanks: "ช่องเติม",
  maxChars: "จำนวนตัวอักษรสูงสุด",
}

export interface ShapeChange {
  /** The question id, or "sections" for the sections themselves. */
  path: string
  message: string
}

/** Where each question sits: its section id and position. */
const placement = (c: GradedQuizContent) =>
  new Map(c.sections.flatMap((s) => s.questions.map((q, i) => [q.id, `${s.id}#${i}`] as const)))

/**
 * Every question whose shape differs between two Versions — [] when a
 * re-import changes only grading. Removed / added questions and a question
 * moved to another section or position count too.
 */
export function sameShape(before: GradedQuizContent, after: GradedQuizContent): ShapeChange[] {
  const changes: ShapeChange[] = []
  const sectionsOf = (c: GradedQuizContent) => canonicalJson(c.sections.map((s) => [s.id, s.title]))
  if (sectionsOf(before) !== sectionsOf(after)) changes.push({ path: "sections", message: "ตอนของข้อสอบเปลี่ยน (id หรือชื่อตอน)" })

  const oldQ = new Map(before.sections.flatMap((s) => s.questions.map((q) => [q.id, q] as const)))
  const newQ = new Map(after.sections.flatMap((s) => s.questions.map((q) => [q.id, q] as const)))
  const oldAt = placement(before)
  const newAt = placement(after)
  for (const [id, q] of oldQ) {
    const next = newQ.get(id)
    if (!next) {
      changes.push({ path: id, message: `ข้อ ${id} ถูกลบ` })
      continue
    }
    const a = questionShape(q)
    const b = questionShape(next)
    const fields = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => canonicalJson(a[k]) !== canonicalJson(b[k]))
    if (oldAt.get(id) !== newAt.get(id)) fields.unshift("ตำแหน่ง")
    if (fields.length > 0) {
      changes.push({ path: id, message: `ข้อ ${id} เปลี่ยนโครง: ${fields.map((f) => SHAPE_LABELS[f] ?? f).join(", ")}` })
    }
  }
  for (const id of newQ.keys()) if (!oldQ.has(id)) changes.push({ path: id, message: `ข้อ ${id} เพิ่มใหม่` })
  return changes
}

/** What the Verifier checks of a file: each trace's expected output, each mcq `verify`, the compiler flags. */
function verified(c: GradedQuizContent): string {
  const programs = c.sections.flatMap((s) =>
    s.questions.map((q) =>
      q.type === "trace" ? [q.id, q.variants.map((v) => [v.id, v.expected])] : q.type === "mcq" ? [q.id, q.verify] : [q.id]
    )
  )
  return canonicalJson([c.language?.flags ?? null, programs])
}

/**
 * A grading change that touches `expected` or `verify` (or the flags they are
 * compiled with) must pass the Verifier again before it is saved (ADR 0015).
 */
export const gradingNeedsVerify = (before: GradedQuizContent, after: GradedQuizContent) => verified(before) !== verified(after)
