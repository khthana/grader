// Lab Manual Score (#162, CONTEXT.md): the points a manager gives by hand for
// the manual part of one rubric item of one Lab Submission. This module is the
// one rule for what a manual score may be, when a submission counts as
// reviewed, and when a newer submission may take the earlier one's points.
// Pure, client-safe.
import { staffPoints } from "@/lib/graded-quizzes/scoring"
import type { LabPack } from "./pack"

export const COMMENT_MAX = 2000

/** Points per rubric id. */
export type ManualScores = Record<string, number>

export interface ManualItem {
  id: string
  label: string
  /** The manual part's full marks. */
  points: number
  manualLabel: string
}

/** The rubric items with a manual part, in rubric order. */
export const manualItems = (pack: LabPack): ManualItem[] =>
  pack.rubric.flatMap((r) => (r.manual ? [{ id: r.id, label: r.label, points: r.manual.points, manualLabel: r.manual.label }] : []))

/**
 * A review body: `{ scores: { [rubricId]: points }, comment? }` — points only for
 * items with a manual part, 0 … that part's points (2 decimals); the items sent
 * are set, the others keep theirs. The comment (trimmed, ≤ 2000) is to the Student.
 */
export function parseManualScores(
  pack: LabPack,
  body: unknown
): { ok: true; scores: ManualScores; comment: string | undefined } | { ok: false; error: string } {
  if (typeof body !== "object" || body === null) return { ok: false, error: "ข้อมูลคะแนนไม่ถูกต้อง" }
  const { scores, comment } = body as Record<string, unknown>
  if (typeof scores !== "object" || scores === null || Array.isArray(scores)) return { ok: false, error: "ไม่มีคะแนนที่จะบันทึก" }
  const items = new Map(manualItems(pack).map((i) => [i.id, i]))
  const out: ManualScores = {}
  for (const [id, value] of Object.entries(scores)) {
    const item = items.get(id)
    if (!item) return { ok: false, error: `ข้อ ${id} ไม่มีส่วนที่ผู้สอนให้คะแนน` }
    const points = staffPoints(value, item.points)
    if (points === null) return { ok: false, error: `ข้อ ${id}: คะแนนต้องอยู่ระหว่าง 0 ถึง ${item.points} (ทศนิยมไม่เกิน 2 ตำแหน่ง)` }
    out[id] = points
  }
  if (comment !== undefined && typeof comment !== "string") return { ok: false, error: "คอมเมนต์ต้องเป็นข้อความ" }
  const text = comment?.trim()
  if (text !== undefined && text.length > COMMENT_MAX) return { ok: false, error: `คอมเมนต์ยาวเกิน ${COMMENT_MAX} ตัวอักษร` }
  return { ok: true, scores: out, comment: text }
}

/** Reviewed = checked, and every manual item has its points. */
export const isReviewed = (pack: LabPack, sub: { status: string }, scores: ManualScores) =>
  canScore(sub) && manualItems(pack).every((i) => i.id in scores)

export type ReviewState = "not-submitted" | "pending" | "reviewed"

/** A Student's row in the review table, by their Counted Lab Submission (null = none). */
export const reviewState = (pack: LabPack, counted: { status: string } | null, scores: ManualScores): ReviewState =>
  !counted ? "not-submitted" : isReviewed(pack, counted, scores) ? "reviewed" : "pending"

/** Manual points may be given only once the submission is checked. */
export const canScore = (sub: { status: string }) => sub.status === "checked"

/** The manual points given so far to the pack's manual items; null when none. */
export function manualTotal(pack: LabPack, scores: ManualScores): number | null {
  const values = manualItems(pack)
    .filter((i) => i.id in scores)
    .map((i) => scores[i.id])
  return values.length ? Math.round(values.reduce((a, b) => a + b, 0) * 100) / 100 : null
}

/** The reviewer's quick steps for one item (keys 1–3): 0, half (down to 2 decimals), full. */
export const MANUAL_STEPS: { label: string; of: (points: number) => number }[] = [
  { label: "0", of: () => 0 },
  { label: "ครึ่ง", of: (points) => Math.floor(points * 50) / 100 },
  { label: "เต็ม", of: (points) => points },
]

type Checked = { hints: string[]; tail_comment?: string } | null

/**
 * "ใช้คะแนนเดิม": a newer submission may take an earlier scored one's points
 * when both are checked and read the same to a reviewer — the same hints and
 * the same tail comment.
 */
export function canReuseScores(earlier: Checked, newer: Checked): boolean {
  if (!earlier || !newer) return false
  const same = (a: string[], b: string[]) => {
    const sortedB = [...b].sort()
    return a.length === b.length && [...a].sort().every((x, i) => x === sortedB[i])
  }
  return same(earlier.hints, newer.hints) && (earlier.tail_comment ?? "") === (newer.tail_comment ?? "")
}

/** "ให้คะแนนผู้สอนเต็ม": every manual item at its full points. */
export const bulkFullScores = (pack: LabPack): ManualScores =>
  Object.fromEntries(manualItems(pack).map((i) => [i.id, i.points]))

/** A manual score that a new Lab Version can't keep, with why. */
export interface MovedManualScore {
  rubricId: string
  points: number
  reason: string
}

/**
 * What a submission's manual scores become on a new Lab Version (#165,
 * CONTEXT "Lab Manual Score"): kept while the rubric item keeps its id and its
 * manual full marks; otherwise moved to history (with why) — that item is
 * waiting to be scored again.
 */
export function carryManualScores(
  from: LabPack,
  to: LabPack,
  scores: ManualScores
): { kept: ManualScores; moved: MovedManualScore[] } {
  const before = new Map(manualItems(from).map((i) => [i.id, i.points]))
  const after = new Map(manualItems(to).map((i) => [i.id, i.points]))
  const kept: ManualScores = {}
  const moved: MovedManualScore[] = []
  for (const [rubricId, points] of Object.entries(scores)) {
    const next = after.get(rubricId)
    const prev = before.get(rubricId)
    if (next === undefined) moved.push({ rubricId, points, reason: `ข้อ ${rubricId} ไม่มีส่วนที่ผู้สอนให้คะแนนแล้ว` })
    else if (next !== prev) moved.push({ rubricId, points, reason: `คะแนนเต็มส่วนผู้สอนเปลี่ยนจาก ${prev} เป็น ${next}` })
    else kept[rubricId] = points
  }
  return { kept, moved }
}
