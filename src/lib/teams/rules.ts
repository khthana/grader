// Team rules (#211, CONTEXT "Team") — the one place they are written: a Team
// has 1 to 3 members, all enrolled in the Course and in the same Group, and a
// Student is in at most one Team per Course. Pure; the routes feed it the
// roster and who already has a Team.
import { groupKeyOf, groupLabel as labelOfGroupKey } from "@/lib/quizzes/windows"

export const MAX_TEAM_SIZE = 3

export interface RosterEntry {
  userId: number
  sid: string | null
  group: string | null
}

export interface TeamLine {
  /** 1-based, as pasted (blank lines count). */
  lineNo: number
  line: string
  sids: string[]
}

export interface TeamPlan {
  teams: { lineNo: number; userIds: number[] }[]
  problems: { lineNo: number; line: string; reason: string }[]
}

/** "กลุ่ม 1" / "ไม่ระบุกลุ่ม" — a roster study_group as the Group pages name it. */
export const teamGroupLabel = (group: string | null) => labelOfGroupKey(groupKeyOf(group))

/** The pasted text: one Team per line, Student ids split by spaces, commas or tabs. */
export function parseTeamLines(text: string): TeamLine[] {
  return text.split(/\r?\n/).flatMap((raw, i) => {
    const line = raw.trim()
    const sids = line.split(/[\s,]+/).filter(Boolean)
    return sids.length === 0 ? [] : [{ lineNo: i + 1, line, sids }]
  })
}

/** Which lines become Teams, and why each other line does not. `teamed` = userIds already in a Team. */
export function planTeams(lines: readonly TeamLine[], roster: readonly RosterEntry[], teamed: ReadonlySet<number>): TeamPlan {
  const bySid = new Map(roster.filter((r) => r.sid).map((r) => [r.sid as string, r]))
  const taken = new Set(teamed)
  const plan: TeamPlan = { teams: [], problems: [] }

  for (const { lineNo, line, sids } of lines) {
    const fail = (reason: string) => plan.problems.push({ lineNo, line, reason })
    const repeated = sids.filter((sid, i) => sids.indexOf(sid) !== i)
    if (repeated.length > 0) { fail(`รหัสซ้ำในบรรทัดเดียวกัน: ${[...new Set(repeated)].join(", ")}`); continue }
    if (sids.length > MAX_TEAM_SIZE) { fail(`มีสมาชิกเกิน ${MAX_TEAM_SIZE} คน`); continue }
    const unknown = sids.filter((sid) => !bySid.has(sid))
    if (unknown.length > 0) { fail(`ไม่ได้ลงทะเบียนในรายวิชานี้: ${unknown.join(", ")}`); continue }
    const members = sids.map((sid) => bySid.get(sid) as RosterEntry)
    const inTeam = members.filter((m) => taken.has(m.userId))
    if (inTeam.length > 0) { fail(`อยู่ในทีมอื่นแล้ว: ${inTeam.map((m) => m.sid).join(", ")}`); continue }
    const groups = [...new Set(members.map((m) => groupKeyOf(m.group)))]
    if (groups.length > 1) { fail(`สมาชิกอยู่ต่างกลุ่มเรียน (${[...new Set(members.map((m) => teamGroupLabel(m.group)))].join(", ")})`); continue }

    for (const m of members) taken.add(m.userId)
    plan.teams.push({ lineNo, userIds: members.map((m) => m.userId) })
  }
  return plan
}

/** Why a Student may not join a Team with these members — null when they may. */
export function checkJoin(
  student: { userId: number; group: string | null },
  members: readonly { userId: number; group: string | null }[]
): string | null {
  if (members.some((m) => m.userId === student.userId)) return "นักศึกษาอยู่ในทีมนี้แล้ว"
  if (members.length >= MAX_TEAM_SIZE) return `ทีมนี้มีสมาชิกครบ ${MAX_TEAM_SIZE} คนแล้ว`
  const teamGroup = members.length > 0 ? groupKeyOf(members[0].group) : null
  if (teamGroup !== null && teamGroup !== groupKeyOf(student.group)) {
    return `นักศึกษาอยู่${teamGroupLabel(student.group)} แต่ทีมนี้เป็น${teamGroupLabel(members[0].group)}`
  }
  return null
}
