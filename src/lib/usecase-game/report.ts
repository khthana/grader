// The Use Case Game report (#14, staff; TA reads): per Student, each scenario's
// result on the **first passing run** (not the best — the spec's rule: it shows
// understanding before the reveals were seen) and how many times they replayed;
// and the class's mistakes by spot, Students who haven't passed counted too, so
// staff can stop and explain during class. Pure and client-safe — the rows come
// from report-loader.ts. Never written to the Gradebook or Scorebook.
import { groupKeyOf, groupLabel } from "@/lib/enrollments/group"
import type { EnrollmentListItem } from "@/lib/enrollments/repository"
import { fullName } from "@/lib/users/name"
import type { GameCheck } from "./repository"

export interface ScenarioResult {
  passed: boolean
  /** Checks of the first passing run, up to and including the pass; null until passed. */
  checks: number | null
  /** Reveals used in that run when it passed; null until passed. */
  reveals: number | null
  /** Runs after the first one (เล่นซ้ำ). */
  replays: number
  /** Every check sent for this scenario, in every run. */
  checksMade: number
}

export interface ClassMistake {
  scenario: string
  spot: string
  /** The spot in Thai, as the game last sent it. */
  label: string
  /** Students who got it wrong at least once — passed or not. */
  students: number
  /** Checks it was wrong in, all Students together. */
  times: number
}

export interface Scenario {
  id: string
  level: number
}

export interface ReportStudent {
  userId: number
  sid: string | null
  /** Title and name, as shown. */
  name: string
  /** The Group, as shown (กลุ่ม 1 / ไม่ระบุกลุ่ม). */
  group: string
  /** By scenario id; a scenario they haven't played is absent. */
  results: Record<string, ScenarioResult>
}

export interface GameReport {
  /** Scenarios anyone on the roster has played, easy → hard. */
  scenarios: Scenario[]
  students: ReportStudent[]
  mistakes: ClassMistake[]
}

export type RosterEntry = Pick<EnrollmentListItem, "userId" | "sid" | "prefix" | "name" | "studyGroup">

export const scenarioLabel = ({ id, level }: Scenario) => `ระดับ ${level} · ${id}`
export const passLabel = (passed: boolean) => (passed ? "ผ่าน" : "ยังไม่ผ่าน")
export const mistakeLabels = (check: Pick<GameCheck, "mistakes">) => check.mistakes.map((m) => m.label).join(", ")

function groupBy<T, K>(items: T[], key: (item: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>()
  for (const item of items) groups.set(key(item), [...(groups.get(key(item)) ?? []), item])
  return groups
}

function scenarioResult(checks: GameCheck[]): ScenarioResult {
  const firstPass = checks
    .filter((c) => c.passed)
    .sort((a, b) => a.runNo - b.runNo || a.checkNo - b.checkNo)[0]
  return {
    passed: !!firstPass,
    checks: firstPass?.checkNo ?? null,
    reveals: firstPass?.revealsUsed ?? null,
    replays: new Set(checks.map((c) => c.runNo)).size - 1,
    checksMade: checks.length,
  }
}

function classMistakes(checks: GameCheck[]): ClassMistake[] {
  const bySpot = new Map<string, ClassMistake & { who: Set<number> }>()
  for (const c of checks) {
    for (const m of c.mistakes) {
      const key = `${c.scenario}\u0000${m.spot}`
      const entry = bySpot.get(key) ?? { scenario: c.scenario, spot: m.spot, label: m.label, students: 0, times: 0, who: new Set() }
      entry.label = m.label // checks come oldest first: the last one wins
      entry.times += 1
      entry.who.add(c.userId)
      bySpot.set(key, entry)
    }
  }
  return [...bySpot.values()]
    .map(({ who, ...m }) => ({ ...m, students: who.size }))
    .sort((a, b) => b.students - a.students || b.times - a.times || a.label.localeCompare(b.label, "th"))
}

/**
 * The report over a course's roster and its kept checks (oldest first). Checks
 * from anyone not on the roster (staff trying the game) are left out;
 * `scenario` narrows only the class's mistakes.
 */
export function buildGameReport(roster: RosterEntry[], checks: GameCheck[], scenario: string | null = null): GameReport {
  const enrolled = new Set(roster.map((r) => r.userId))
  const rosterChecks = checks.filter((c) => enrolled.has(c.userId))

  const levels = new Map(rosterChecks.map((c) => [c.scenario, c.level]))
  const scenarios = [...levels].map(([id, level]) => ({ id, level })).sort((a, b) => a.level - b.level || a.id.localeCompare(b.id))

  const byStudent = groupBy(rosterChecks, (c) => c.userId)
  const students = roster.map((r) => {
    const byScenario = groupBy(byStudent.get(r.userId) ?? [], (c) => c.scenario)
    const results: Record<string, ScenarioResult> = {}
    for (const [id, scenarioChecks] of byScenario) results[id] = scenarioResult(scenarioChecks)
    return {
      userId: r.userId,
      sid: r.sid,
      name: fullName({ title: r.prefix, name: r.name }),
      group: groupLabel(groupKeyOf(r.studyGroup)),
      results,
    }
  })

  return {
    scenarios,
    students,
    mistakes: classMistakes(scenario === null ? rosterChecks : rosterChecks.filter((c) => c.scenario === scenario)),
  }
}

const checkedAtLabel = (iso: string) => new Date(iso).toLocaleString("th-TH", { timeZone: "Asia/Bangkok" })

/** The report as Excel sheets (rows of cells): รายคน, จุดผิดรวม and every check (ประวัติรอบตรวจ). */
export function gameReportSheets(report: GameReport, checks: GameCheck[]) {
  const people = new Map(report.students.map((s) => [s.userId, s]))
  const students: (string | number | null)[][] = [
    [
      "รหัสนักศึกษา",
      "ชื่อ",
      "กลุ่ม",
      ...report.scenarios.flatMap((sc) =>
        ["ผ่าน", "รอบตรวจ (การเล่นแรกที่ผ่าน)", "เฉลยจุด", "เล่นซ้ำ"].map((h) => `${scenarioLabel(sc)}: ${h}`)
      ),
    ],
    ...report.students.map((s) => [
      s.sid,
      s.name,
      s.group,
      ...report.scenarios.flatMap(({ id }) => {
        const r = s.results[id]
        return r ? [passLabel(r.passed), r.checks, r.reveals, r.replays] : ["ยังไม่เล่น", null, null, null]
      }),
    ]),
  ]
  const mistakes: (string | number)[][] = [
    ["โจทย์", "ตำแหน่ง", "จำนวนคนที่ผิด", "จำนวนครั้งที่ผิด"],
    ...report.mistakes.map((m) => [m.scenario, m.label, m.students, m.times]),
  ]
  const history: (string | number | null)[][] = [
    ["รหัสนักศึกษา", "ชื่อ", "โจทย์", "การเล่น", "รอบตรวจ", "เวลาที่ตรวจ", "ผล", "เฉลยจุด", "จุดผิด"],
    ...checks.flatMap((c) => {
      const s = people.get(c.userId)
      if (!s) return []
      return [[s.sid, s.name, c.scenario, c.runNo, c.checkNo, checkedAtLabel(c.checkedAt), passLabel(c.passed), c.revealsUsed, mistakeLabels(c)]]
    }),
  ]
  return { students, mistakes, history }
}
