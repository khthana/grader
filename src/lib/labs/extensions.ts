// Lab Extensions (#164, CONTEXT "Lab Extension"): a Lab Window set for one
// Student, with a reason, that replaces their Group's window for that Lab —
// illness, or moving to another lab day. `labWindowFor` is the one rule for
// which window a Student is judged by (like a Graded Quiz Make-up's
// `sittingWindowFor`), so seeing the Lab, being let in or refused, and the late
// mark can't disagree. The times read by the Lab Window rule (`labWindowState`).
import { isProjectMilestone } from "./category"
import type { Queryable } from "@/lib/db"
import type { CourseKey } from "@/lib/courses/types"
import { getTeamOf, listTeams } from "@/lib/teams/repository"
import { groupLabel, parseInstant } from "@/lib/quizzes/windows"
import type { RosterStudent } from "./review"
import { labOpenRefused, labWindowError, type LabFixturesGate, labWindowState, type LabWindow, type LabWindowState } from "./windows"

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
  gate: LabFixturesGate,
  stored: WindowTimes | null,
  next: WindowTimes,
  now: Date
) => labOpenRefused(gate, stored ? [labWindowFor(null, stored).window!] : [], [labWindowFor(null, next).window!], now)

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
  /** Their Team's Extension replaces this one now (#218). */
  byTeam: boolean
}

/** Every Extension of the Lab whose Student is on the roster, in roster order, with its state at `now`. */
/** A roster Student with their Group as the Lab Windows name it. */
export interface LabRosterStudent extends RosterStudent {
  groupLabel: string
}

export const withGroupLabel = (s: RosterStudent): LabRosterStudent => ({ ...s, groupLabel: groupLabel(s.groupKey) })

export function extensionRows(
  roster: RosterStudent[],
  extensions: Map<number, LabExtension>,
  now: Date,
  byTeam: Set<number> = new Set()
): ExtensionRow[] {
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
        byTeam: byTeam.has(s.userId),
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

// ── A Team's Lab Extension (#218) ─────────────────────────────────────────────
// On a Project Milestone staff give a Team one window: every member is judged by
// it — their sends are the Team's, so they can't have different deadlines.

/**
 * Only a Project Milestone takes a Team's Lab Extension — and only then is one
 * applied: a Lab switched back to หมวด Lab ignores the ones it kept.
 */
export const takesTeamExtensions = (lab: { category: string }) => isProjectMilestone(lab)

/** A Lab as the Extension readers need it. */
type ExtensionLab = { id: number; category: string }

/**
 * The Extension a Student is judged by: their Team's on this Lab, else their own.
 * A Team's wins — a member's own (set before the Team's) would let one member
 * send to the Team when the others can't.
 */
export function effectiveExtension<T extends WindowTimes>(own: T | null, team: T | null): T | null {
  return team ?? own
}

export interface TeamExtension extends LabExtensionDraft {
  teamId: number
}

interface TeamExtensionDbRow extends Omit<ExtensionDbRow, "user_id"> {
  team_id: number
}

const toTeamExtension = (r: TeamExtensionDbRow): TeamExtension => ({
  teamId: r.team_id,
  opensAt: new Date(r.opens_at),
  dueAt: r.due_at === null ? null : new Date(r.due_at),
  closesAt: new Date(r.closes_at),
  reason: r.reason,
})

const TEAM_COLS = "team_id, opens_at, due_at, closes_at, reason"

/** Every Team Extension of a Lab, by Team id. */
export async function listTeamExtensions(db: Queryable, labId: number): Promise<Map<number, TeamExtension>> {
  const { rows } = await db.query<TeamExtensionDbRow>(
    `SELECT ${TEAM_COLS} FROM lab_team_extensions WHERE lab_id = $1::int`,
    [labId]
  )
  return new Map(rows.map((r) => [r.team_id, toTeamExtension(r)]))
}

export async function getTeamExtension(db: Queryable, labId: number, teamId: number): Promise<TeamExtension | null> {
  const { rows } = await db.query<TeamExtensionDbRow>(
    `SELECT ${TEAM_COLS} FROM lab_team_extensions WHERE lab_id = $1::int AND team_id = $2::int`,
    [labId, teamId]
  )
  return rows[0] ? toTeamExtension(rows[0]) : null
}

/** One Team's Extensions for each Lab of `labIds`, by Lab id. */
export async function listTeamExtensionsOf(db: Queryable, labIds: number[], teamId: number): Promise<Map<number, TeamExtension>> {
  const byLab = new Map<number, TeamExtension>()
  if (labIds.length === 0) return byLab
  const { rows } = await db.query<TeamExtensionDbRow & { lab_id: number }>(
    `SELECT lab_id, ${TEAM_COLS} FROM lab_team_extensions WHERE lab_id = ANY($1::int[]) AND team_id = $2::int`,
    [labIds, teamId]
  )
  for (const r of rows) byLab.set(r.lab_id, toTeamExtension(r))
  return byLab
}

/** Set (replace) a Team's Extension — delete + insert, no upsert (pg-mem). */
export async function saveTeamExtension(
  db: Queryable,
  labId: number,
  teamId: number,
  e: LabExtensionDraft,
  setBy: number
): Promise<void> {
  await db.query(`DELETE FROM lab_team_extensions WHERE lab_id = $1::int AND team_id = $2::int`, [labId, teamId])
  await db.query(
    `INSERT INTO lab_team_extensions (lab_id, team_id, opens_at, due_at, closes_at, reason, set_by)
     VALUES ($1::int, $2::int, $3, $4, $5, $6, $7::int)`,
    [labId, teamId, e.opensAt, e.dueAt, e.closesAt, e.reason, setBy]
  )
}

/** Remove a Team's Extension; false when it had none. */
export async function deleteTeamExtension(db: Queryable, labId: number, teamId: number): Promise<boolean> {
  const { rows } = await db.query(
    `DELETE FROM lab_team_extensions WHERE lab_id = $1::int AND team_id = $2::int RETURNING team_id`,
    [labId, teamId]
  )
  return rows.length > 0
}

/**
 * Every Student's Extension on a Lab, by user id, as `effectiveExtension` judges
 * it: each member of a Team with one takes the Team's. `teams` = the course's
 * Teams' members now.
 */
export function effectiveExtensions(
  own: Map<number, LabExtension>,
  teamExtensions: Map<number, TeamExtension>,
  teams: { id: number; members: { userId: number }[] }[]
): Map<number, WindowTimes> {
  const out = new Map<number, WindowTimes>(own)
  for (const team of teams) {
    const e = teamExtensions.get(team.id)
    if (!e) continue
    for (const m of team.members) out.set(m.userId, effectiveExtension<WindowTimes>(own.get(m.userId) ?? null, e) ?? e)
  }
  return out
}

/** The members of a Lab's Teams with an Extension now (none unless a Project Milestone), and those Extensions. */
async function appliedTeamExtensions(db: Queryable, course: CourseKey, lab: ExtensionLab) {
  const teamExtensions = takesTeamExtensions(lab) ? await listTeamExtensions(db, lab.id) : new Map<number, TeamExtension>()
  const teams = teamExtensions.size > 0 ? await listTeams(db, course) : []
  return { teamExtensions, teams }
}

/** Every Student's Extension on a Lab (their own, or their Team's), by user id. */
export async function listEffectiveExtensions(db: Queryable, course: CourseKey, lab: ExtensionLab): Promise<Map<number, WindowTimes>> {
  const { teamExtensions, teams } = await appliedTeamExtensions(db, course, lab)
  return effectiveExtensions(await listLabExtensions(db, lab.id), teamExtensions, teams)
}

/** The Students whose own Extension a Team's replaces now (#218) — the Extensions card marks them. */
export async function overriddenByTeam(db: Queryable, course: CourseKey, lab: ExtensionLab): Promise<Set<number>> {
  const { teamExtensions, teams } = await appliedTeamExtensions(db, course, lab)
  return new Set(teams.filter((t) => teamExtensions.has(t.id)).flatMap((t) => t.members.map((m) => m.userId)))
}

/** The Extension one Student is judged by on a Lab — their Team's, else their own — or null. */
export async function getEffectiveExtension(
  db: Queryable,
  course: CourseKey,
  lab: ExtensionLab,
  userId: number
): Promise<WindowTimes | null> {
  const team = takesTeamExtensions(lab) ? await getTeamOf(db, course, userId) : null
  return effectiveExtension<WindowTimes>(
    await getLabExtension(db, lab.id, userId),
    team ? await getTeamExtension(db, lab.id, team.id) : null
  )
}

/** One Student's Extension on each Lab of `labs` — their Team's, else their own — by Lab id. */
export async function listStudentEffectiveExtensions(
  db: Queryable,
  course: CourseKey,
  labs: ExtensionLab[],
  userId: number
): Promise<Map<number, WindowTimes>> {
  const labIds = labs.map((l) => l.id)
  const own = await listStudentExtensions(db, labIds, userId)
  const milestones = labs.filter(takesTeamExtensions).map((l) => l.id)
  const team = milestones.length > 0 ? await getTeamOf(db, course, userId) : null
  const ofTeam = team ? await listTeamExtensionsOf(db, milestones, team.id) : new Map<number, TeamExtension>()
  const out = new Map<number, WindowTimes>()
  for (const id of labIds) {
    const e = effectiveExtension<WindowTimes>(own.get(id) ?? null, ofTeam.get(id) ?? null)
    if (e) out.set(id, e)
  }
  return out
}

/** A Team in the manager's list: number, members' names and Group. */
export interface LabTeamOption {
  teamId: number
  teamNo: number
  /** "65010001 นาย ก, 65010002 นางสาว ข". */
  members: string
  groupLabel: string
}

export interface TeamExtensionRow extends LabTeamOption {
  opensAt: string
  dueAt: string | null
  closesAt: string
  reason: string
  state: LabWindowState
}

export function teamExtensionRows(
  teams: LabTeamOption[],
  extensions: Map<number, TeamExtension>,
  now: Date
): TeamExtensionRow[] {
  return teams.flatMap((t) => {
    const e = extensions.get(t.teamId)
    if (!e) return []
    return [
      {
        ...t,
        opensAt: e.opensAt.toISOString(),
        dueAt: e.dueAt?.toISOString() ?? null,
        closesAt: e.closesAt.toISOString(),
        reason: e.reason,
        state: labWindowState(e, now),
      },
    ]
  })
}

/** The `lab.extension` log detail of a Team's, e.g. "ขยายเวลาทีม 3: เปิด … เหตุผล: …". */
export function teamExtensionLogDetail(team: { teamNo: number }, e: LabExtensionDraft | null): string {
  return extensionLogDetail({ idCode: `ทีม ${team.teamNo}`, name: "" }, e)
}
