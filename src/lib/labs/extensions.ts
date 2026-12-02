// Lab Extensions (#164, CONTEXT "Lab Extension"): a Lab Window set for one
// Student, with a reason, that replaces their Group's window for that Lab —
// illness, or moving to another lab day. `labWindowFor` is the one rule for
// which window a Student is judged by (like a Graded Quiz Make-up's
// `sittingWindowFor`), so seeing the Lab, being let in or refused, and the late
// mark can't disagree. The times read by the Lab Window rule (`labWindowState`).
import type { Queryable } from "@/lib/db"
import { groupLabel, parseInstant } from "@/lib/quizzes/windows"
import type { FixturesStatus } from "./repository"
import type { RosterStudent } from "./review"
import { labOpenRefused, labWindowError, labWindowState, type LabWindow, type LabWindowState } from "./windows"

export const MAX_EXTENSION_REASON_CHARS = 500

export interface LabExtension {
  userId: number
  opensAt: Date
  dueAt: Date | null
  closesAt: Date
  reason: string
}

/** A window's times — what an Extension shares with a Lab Window. */
export type WindowTimes = Omit<LabWindow, "groupKey">

/** The times + reason of an Extension being set (the route adds the Student). */
export type LabExtensionDraft = Omit<LabExtension, "userId">

/**
 * The window a Student is judged by: their Extension when they have one —
 * under their Group's key — else their Group's.
 */
export function labWindowFor(
  groupWindow: LabWindow | null,
  extension: WindowTimes | null,
  groupKey = groupWindow?.groupKey ?? ""
): { source: "group" | "extension"; window: LabWindow | null } {
  if (!extension) return { source: "group", window: groupWindow }
  return {
    source: "extension",
    window: { groupKey, opensAt: extension.opensAt, dueAt: extension.dueAt, closesAt: extension.closesAt },
  }
}

/**
 * A manager's `{ opensAt, dueAt?, closesAt, reason }` merged over the stored
 * Extension (omitted keeps it; ISO, "now" or null as for a Lab Window). An
 * opening and a Close Date are required, the Due Date may be null (never late),
 * the order is the Lab Window's, and a reason is required (≤ 500).
 */
export function mergeLabExtension(
  input: unknown,
  ctx: { stored: LabExtensionDraft | null; now: Date }
): { ok: true; extension: LabExtensionDraft } | { ok: false; error: string } {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return { ok: false, error: "ข้อมูลไม่ถูกต้อง" }
  const b = input as Record<string, unknown>
  const open = parseInstant(b.opensAt, ctx.now)
  const due = parseInstant(b.dueAt, ctx.now)
  const close = parseInstant(b.closesAt, ctx.now)
  if (!open || !due || !close) return { ok: false, error: "วันเวลาไม่ถูกต้อง" }
  const opensAt = open.keep ? (ctx.stored?.opensAt ?? null) : open.value
  const dueAt = due.keep ? (ctx.stored?.dueAt ?? null) : due.value
  const closesAt = close.keep ? (ctx.stored?.closesAt ?? null) : close.value
  if (!opensAt || !closesAt) return { ok: false, error: "ระบุเวลาเปิดและเวลาปิดของการขยายเวลา" }
  const orderError = labWindowError({ opensAt, dueAt, closesAt })
  if (orderError) return { ok: false, error: orderError }

  if (b.reason !== undefined && typeof b.reason !== "string") return { ok: false, error: "เหตุผลต้องเป็นข้อความ" }
  const reason = typeof b.reason === "string" ? b.reason.trim() : (ctx.stored?.reason ?? "")
  if (reason === "") return { ok: false, error: "ใส่เหตุผลที่ขยายเวลา" }
  if (reason.length > MAX_EXTENSION_REASON_CHARS) {
    return { ok: false, error: `เหตุผลยาวเกิน ${MAX_EXTENSION_REASON_CHARS} ตัวอักษร` }
  }
  return { ok: true, extension: { opensAt, dueAt, closesAt, reason } }
}

/** The Lab Window's Fixtures gate, for one Extension: opening it (new, moved, reopened) needs passed Fixtures. */
export const extensionOpenRefused = (
  status: FixturesStatus,
  stored: WindowTimes | null,
  next: WindowTimes,
  now: Date
) => labOpenRefused(status, stored ? [labWindowFor(null, stored).window!] : [], [labWindowFor(null, next).window!], now)

// ── Storage ───────────────────────────────────────────────────────────────────
interface ExtensionDbRow {
  user_id: number
  opens_at: Date | string
  due_at: Date | string | null
  closes_at: Date | string
  reason: string
}

const toExtension = (r: ExtensionDbRow): LabExtension => ({
  userId: r.user_id,
  opensAt: new Date(r.opens_at),
  dueAt: r.due_at === null ? null : new Date(r.due_at),
  closesAt: new Date(r.closes_at),
  reason: r.reason,
})

const COLS = "user_id, opens_at, due_at, closes_at, reason"

/** Every Extension of a Lab, by Student. */
export async function listLabExtensions(db: Queryable, labId: number): Promise<Map<number, LabExtension>> {
  const { rows } = await db.query<ExtensionDbRow>(`SELECT ${COLS} FROM lab_extensions WHERE lab_id = $1::int`, [labId])
  return new Map(rows.map((r) => [r.user_id, toExtension(r)]))
}

export async function getLabExtension(db: Queryable, labId: number, userId: number): Promise<LabExtension | null> {
  const { rows } = await db.query<ExtensionDbRow>(
    `SELECT ${COLS} FROM lab_extensions WHERE lab_id = $1::int AND user_id = $2::int`,
    [labId, userId]
  )
  return rows[0] ? toExtension(rows[0]) : null
}

/** One Student's Extensions for each Lab of `labIds`, by Lab id. */
export async function listStudentExtensions(db: Queryable, labIds: number[], userId: number): Promise<Map<number, LabExtension>> {
  const byLab = new Map<number, LabExtension>()
  if (labIds.length === 0) return byLab
  const { rows } = await db.query<ExtensionDbRow & { lab_id: number }>(
    `SELECT lab_id, ${COLS} FROM lab_extensions WHERE lab_id = ANY($1::int[]) AND user_id = $2::int`,
    [labIds, userId]
  )
  for (const r of rows) byLab.set(r.lab_id, toExtension(r))
  return byLab
}

/** Set (replace) one Student's Extension — delete + insert, no upsert (pg-mem). */
export async function saveLabExtension(
  db: Queryable,
  labId: number,
  userId: number,
  e: LabExtensionDraft,
  setBy: number
): Promise<void> {
  await db.query(`DELETE FROM lab_extensions WHERE lab_id = $1::int AND user_id = $2::int`, [labId, userId])
  await db.query(
    `INSERT INTO lab_extensions (lab_id, user_id, opens_at, due_at, closes_at, reason, set_by)
     VALUES ($1::int, $2::int, $3, $4, $5, $6, $7::int)`,
    [labId, userId, e.opensAt, e.dueAt, e.closesAt, e.reason, setBy]
  )
}

/** Remove one Student's Extension; false when they had none. */
export async function deleteLabExtension(db: Queryable, labId: number, userId: number): Promise<boolean> {
  const { rows } = await db.query(
    `DELETE FROM lab_extensions WHERE lab_id = $1::int AND user_id = $2::int RETURNING user_id`,
    [labId, userId]
  )
  return rows.length > 0
}

// ── The manager's list ────────────────────────────────────────────────────────
export interface ExtensionRow extends LabRosterStudent {
  opensAt: string
  dueAt: string | null
  closesAt: string
  reason: string
  state: LabWindowState
}

/** Every Extension of the Lab whose Student is on the roster, in roster order, with its state at `now`. */
/** A roster Student with their Group as the Lab Windows name it. */
export interface LabRosterStudent extends RosterStudent {
  groupLabel: string
}

export const withGroupLabel = (s: RosterStudent): LabRosterStudent => ({ ...s, groupLabel: groupLabel(s.groupKey) })

export function extensionRows(roster: RosterStudent[], extensions: Map<number, LabExtension>, now: Date): ExtensionRow[] {
  return roster.flatMap((s) => {
    const e = extensions.get(s.userId)
    if (!e) return []
    return [
      {
        ...withGroupLabel(s),
        opensAt: e.opensAt.toISOString(),
        dueAt: e.dueAt?.toISOString() ?? null,
        closesAt: e.closesAt.toISOString(),
        reason: e.reason,
        state: labWindowState(e, now),
      },
    ]
  })
}

/** The `lab.extension` log detail, e.g. "ขยายเวลา 65010001: เปิด … ปิด 2026-12-03T… เหตุผล: ลาป่วย". */
export function extensionLogDetail(student: { idCode: string | null; name: string }, e: LabExtensionDraft | null): string {
  const who = student.idCode ?? student.name
  if (!e) return `ยกเลิกการขยายเวลา ${who}`
  const due = e.dueAt ? ` กำหนดส่ง ${e.dueAt.toISOString()}` : ""
  return `ขยายเวลา ${who}: เปิด ${e.opensAt.toISOString()}${due} ปิด ${e.closesAt.toISOString()} เหตุผล: ${e.reason}`
}
