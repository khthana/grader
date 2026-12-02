// Lab Windows (#161, ADR 0017): per (Lab × Group) an opening instant, a Due Date
// and a Close Date. The one rule for what a window means now is
// `labWindowState` — the Round Window rule for "has it opened" and the
// Submission Window rule for open / late / closed, so a Lab and a Problem
// can't disagree about a deadline. Groups follow the Quiz windows
// (`group_key ''` = ไม่ระบุกลุ่ม, "now" = the server clock).
import type { Queryable } from "@/lib/db"
import { submissionWindow } from "@/lib/problems/submission-window"
import { roundWindow } from "@/lib/quizzes/round-window"
import { groupLabel, parseInstant } from "@/lib/quizzes/windows"
import type { RecheckStatus } from "./identity"
import type { FixturesStatus } from "./repository"

export interface LabWindow {
  groupKey: string
  opensAt: Date | null
  dueAt: Date | null
  closesAt: Date | null
}

export type LabWindowState = "not-open" | "open" | "late" | "closed"

export interface LabWindowRow {
  groupKey: string
  label: string
  opensAt: string | null
  dueAt: string | null
  closesAt: string | null
  state: LabWindowState
}

const iso = (d: Date | null) => d?.toISOString() ?? null

/**
 * Not open before its opening instant (or with none); then open until the Due
 * Date, late until the Close Date, closed after it. A missing window never opens.
 */
export function labWindowState(w: Omit<LabWindow, "groupKey"> | null, now: Date): LabWindowState {
  if (!w || roundWindow({ opensAt: w.opensAt, closesAt: null }, now) === "not-open") return "not-open"
  return submissionWindow({ dueAt: iso(w.dueAt), closeAt: iso(w.closesAt) }, now)
}

/** Does this window take a Lab Submission now? Late ones are taken, marked late. */
export const takesSubmissions = (state: LabWindowState) => state === "open" || state === "late"

/**
 * Merge a staff edit over the stored windows: each change names a `groupKey`
 * and sets `opensAt` / `dueAt` / `closesAt` to an ISO instant, "now" or null
 * (omitted keeps it). Returns the changed windows to save, or the first error.
 */
export function mergeLabWindowChanges(
  changes: unknown,
  ctx: { stored: LabWindow[]; groups: string[]; now: Date }
): { ok: true; windows: LabWindow[] } | { ok: false; error: string } {
  if (!Array.isArray(changes) || changes.length === 0) return { ok: false, error: "ไม่มีช่วงเวลาที่จะบันทึก" }
  const changed: LabWindow[] = []
  for (const c of changes) {
    if (typeof c !== "object" || c === null) return { ok: false, error: "ข้อมูลช่วงเวลาไม่ถูกต้อง" }
    const { groupKey, opensAt, dueAt, closesAt } = c as Record<string, unknown>
    if (typeof groupKey !== "string" || !ctx.groups.includes(groupKey)) {
      return { ok: false, error: "ไม่พบกลุ่มนี้ในรายวิชา" }
    }
    if (changed.some((w) => w.groupKey === groupKey)) return { ok: false, error: `${groupLabel(groupKey)} ซ้ำกัน` }
    const open = parseInstant(opensAt, ctx.now)
    const due = parseInstant(dueAt, ctx.now)
    const close = parseInstant(closesAt, ctx.now)
    if (!open || !due || !close) return { ok: false, error: "วันเวลาไม่ถูกต้อง" }

    const base = ctx.stored.find((w) => w.groupKey === groupKey)
    const next: LabWindow = {
      groupKey,
      opensAt: open.keep ? (base?.opensAt ?? null) : open.value,
      dueAt: due.keep ? (base?.dueAt ?? null) : due.value,
      closesAt: close.keep ? (base?.closesAt ?? null) : close.value,
    }
    const error = labWindowError(next)
    if (error) return { ok: false, error: `${groupLabel(groupKey)}: ${error}` }
    changed.push(next)
  }
  return { ok: true, windows: changed }
}

/** What is wrong with a window's order of times, or null (a Lab Extension keeps it too). */
export function labWindowError({ opensAt, dueAt, closesAt }: Omit<LabWindow, "groupKey">): string | null {
  if (opensAt && dueAt && dueAt < opensAt) return "กำหนดส่งต้องไม่ก่อนเวลาเปิด"
  if (dueAt && closesAt && closesAt < dueAt) return "เวลาปิดต้องไม่ก่อนกำหนดส่ง"
  if (opensAt && closesAt && closesAt <= opensAt) return "เวลาปิดต้องหลังเวลาเปิด"
  return null
}

/**
 * Whether `changed` opens a submission period: sets or moves an opening
 * instant (now or later), or brings a closed window back. Closing a window,
 * moving its Due Date or clearing its opening never does.
 */
function opensLabWindow(stored: LabWindow[], changed: LabWindow[], now: Date): boolean {
  return changed.some((w) => {
    if (w.opensAt === null) return false
    const base = stored.find((s) => s.groupKey === w.groupKey) ?? null
    if (w.opensAt.getTime() !== base?.opensAt?.getTime()) return true
    return labWindowState(base, now) === "closed" && labWindowState(w, now) !== "closed"
  })
}

/** What the Fixtures gate reads of the Lab's current Version (`LabRecord` has both). */
export interface LabFixturesGate {
  fixturesStatus: FixturesStatus
  /** A re-check after the Runner Identity changed (#166); failed counts as failed Fixtures, pending doesn't. */
  recheckStatus: RecheckStatus | null
}

/**
 * The Fixtures gate on a windows change: refused when it opens a submission
 * period on a Version whose Fixtures haven't passed, or failed their re-check
 * on a new Runner Identity — Students can't submit into an unchecked Lab.
 * Closing or moving deadlines is never refused, so open windows keep working.
 */
export const labOpenRefused = (gate: LabFixturesGate, stored: LabWindow[], changed: LabWindow[], now: Date) =>
  (gate.fixturesStatus !== "passed" || gate.recheckStatus === "failed") && opensLabWindow(stored, changed, now)

// ── Storage ───────────────────────────────────────────────────────────────────
interface WindowDbRow {
  group_key: string
  opens_at: Date | string | null
  due_at: Date | string | null
  closes_at: Date | string | null
}

const date = (v: Date | string | null) => (v === null ? null : new Date(v))
const toWindow = (r: WindowDbRow): LabWindow => ({
  groupKey: r.group_key,
  opensAt: date(r.opens_at),
  dueAt: date(r.due_at),
  closesAt: date(r.closes_at),
})

export async function listLabWindows(db: Queryable, labId: number): Promise<LabWindow[]> {
  const { rows } = await db.query<WindowDbRow>(
    `SELECT group_key, opens_at, due_at, closes_at FROM lab_windows WHERE lab_id = $1::int`,
    [labId]
  )
  return rows.map(toWindow)
}

/** One Group's window for every Lab of `labIds`, by Lab id. */
export async function listGroupLabWindows(db: Queryable, labIds: number[], groupKey: string): Promise<Map<number, LabWindow>> {
  const byLab = new Map<number, LabWindow>()
  if (labIds.length === 0) return byLab
  const { rows } = await db.query<WindowDbRow & { lab_id: number }>(
    `SELECT lab_id, group_key, opens_at, due_at, closes_at FROM lab_windows WHERE lab_id = ANY($1::int[]) AND group_key = $2`,
    [labIds, groupKey]
  )
  for (const r of rows) byLab.set(r.lab_id, toWindow(r))
  return byLab
}

/** Replace the given windows (delete + insert — no upsert, for pg-mem). */
export async function saveLabWindows(db: Queryable, labId: number, windows: LabWindow[]): Promise<void> {
  for (const w of windows) {
    await db.query(`DELETE FROM lab_windows WHERE lab_id = $1::int AND group_key = $2`, [labId, w.groupKey])
    await db.query(
      `INSERT INTO lab_windows (lab_id, group_key, opens_at, due_at, closes_at) VALUES ($1::int, $2, $3, $4, $5)`,
      [labId, w.groupKey, w.opensAt, w.dueAt, w.closesAt]
    )
  }
}

/** One row per Group (in `groups` order) with its window and state now. */
export function labWindowGrid(groups: string[], stored: LabWindow[], now: Date): LabWindowRow[] {
  const byGroup = new Map(stored.map((w) => [w.groupKey, w]))
  return groups.map((groupKey) => {
    const w = byGroup.get(groupKey) ?? null
    return {
      groupKey,
      label: groupLabel(groupKey),
      opensAt: iso(w?.opensAt ?? null),
      dueAt: iso(w?.dueAt ?? null),
      closesAt: iso(w?.closesAt ?? null),
      state: labWindowState(w, now),
    }
  })
}
