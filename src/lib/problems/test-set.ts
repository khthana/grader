// Split Test Set (#225): the one rule for which Test Cases a Group runs.
//
// A Problem's Test Cases are either Shared (no case names a Group — every
// Problem before #225) or Split: every case belongs to exactly one Group, so
// one Group's cases (visible examples or hidden pass/fail) tell another Group
// nothing. The mode is derived from the cases themselves, never stored apart
// from them, so the two can't disagree. A Student runs and is graded against
// their current Group's cases only — never another Group's as a fallback.
// Pure, so the editor (client) and the server share it.

import { compareGroupKeys, groupKeyOf, groupLabel } from "@/lib/enrollments/group"
import { testCaseScore } from "./score"

/** The groupKey of a Shared Test Case. */
export const SHARED = ""

export type TestSetMode = "shared" | "split"

interface Grouped {
  groupKey?: string
}

const groupOf = (tc: Grouped) => tc.groupKey ?? SHARED

export const testSetGroupLabel = groupLabel

export function testSetMode(cases: readonly Grouped[]): TestSetMode {
  return cases.some((tc) => groupOf(tc) !== SHARED) ? "split" : "shared"
}

/** The Groups a Split set names, each once, in numeric order ([] for Shared). */
export function testSetGroups(cases: readonly Grouped[]): string[] {
  const groups = new Set(cases.map(groupOf).filter((g) => g !== SHARED))
  return [...groups].sort(compareGroupKeys)
}

/** The Roster's named Groups (enrollments.study_group values) — a Split set's tabs. */
export function rosterTestGroups(studyGroups: readonly (string | null)[]): string[] {
  return testSetGroups(studyGroups.map((g) => ({ groupKey: groupKeyOf(g) })))
}

/** The cases `group` runs: the whole Shared set, or only that Group's own. */
export function casesForGroup<C extends Grouped>(cases: readonly C[], group: string | null): C[] {
  if (testSetMode(cases) === "shared") return [...cases]
  if (group == null || group === SHARED) return []
  return cases.filter((tc) => groupOf(tc) === group)
}

/**
 * The Problem as `group` runs it, or null when a Split Problem has no cases
 * for that Group (a Group added later, or a Student with no Group) — then the
 * Student can neither run nor submit.
 */
export function testSetFor<P extends { testCases: readonly Grouped[] }>(problem: P, group: string | null): P | null {
  if (testSetMode(problem.testCases) === "shared") return problem
  const testCases = casesForGroup(problem.testCases, group)
  return testCases.length > 0 ? { ...problem, testCases } : null
}

/** The Group a staff member's test run uses: the one asked for, else the first. */
export function staffTestGroup(cases: readonly Grouped[], requested: string | null | undefined): string | null {
  const groups = testSetGroups(cases)
  if (groups.length === 0) return null
  return requested != null && groups.includes(requested) ? requested : groups[0]
}

/**
 * Why this set can't be saved, or null. Split: every case names a Group and
 * every Group's cases sum to the same score, so the Problem is worth the same
 * to every Group. `tabs` (the editor's Groups) also refuses an empty tab.
 */
export function testSetError(
  cases: readonly (Grouped & { score?: number | null })[],
  tabs?: readonly string[]
): string | null {
  if (testSetMode(cases) === "shared") return null
  if (cases.some((tc) => groupOf(tc) === SHARED)) {
    return "ทุก test case ต้องระบุกลุ่มเมื่อแยกตามกลุ่ม"
  }
  const [empty] = groupsWithoutCases(cases, tabs ?? [])
  if (empty !== undefined) return `${testSetGroupLabel(empty)} ยังไม่มี test case`
  const totals = testSetGroups(cases).map((g) => ({ g, total: groupTotal(cases, g) }))
  if (new Set(totals.map((t) => t.total)).size > 1) {
    const list = totals.map((t) => `${testSetGroupLabel(t.g)} = ${t.total}`).join(", ")
    return `คะแนนรวมของแต่ละกลุ่มต้องเท่ากัน (${list})`
  }
  return null
}

/** One Group's total — the Split Problem's max score (every Group's is equal). */
export function groupTotal(cases: readonly (Grouped & { score?: number | null })[], group: string): number {
  return cases.filter((tc) => groupOf(tc) === group).reduce((sum, tc) => sum + testCaseScore(tc.score), 0)
}

/**
 * Shared → Split: a copy of the set for every Group, Group by Group in order
 * (ids dropped — each copy is a new case). The stored Group's copy is the same
 * cases its Submissions were graded with.
 */
export function splitAcross<C extends Grouped & { sortOrder: number; id?: number }>(
  cases: readonly C[],
  groups: readonly string[]
): Array<Omit<C, "id">> {
  const ordered = [...cases].sort((a, b) => a.sortOrder - b.sortOrder)
  return groups.flatMap((groupKey) =>
    ordered.map((tc) => {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { id, ...rest } = tc
      return { ...rest, groupKey }
    })
  ).map((tc, sortOrder) => ({ ...tc, sortOrder }))
}

/**
 * Split → Shared (#226): the chosen Group's cases become the one Shared set;
 * every other Group's cases are dropped. The kept cases keep their ids.
 */
export function sharedFrom<C extends Grouped & { sortOrder: number }>(cases: readonly C[], keep: string): C[] {
  return cases
    .filter((tc) => groupOf(tc) === keep)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((tc, sortOrder) => ({ ...tc, groupKey: SHARED, sortOrder }))
}

/** The cases of every Group but `group` (a tab whose Group left the Roster, #226). */
export function withoutGroup<C extends Grouped & { sortOrder: number }>(cases: readonly C[], group: string): C[] {
  return cases.filter((tc) => groupOf(tc) !== group).map((tc, sortOrder) => ({ ...tc, sortOrder }))
}

/** The Groups among `groups` with no case — an empty tab. */
function groupsWithoutCases(cases: readonly Grouped[], groups: readonly string[]): string[] {
  return groups.filter((g) => !cases.some((tc) => groupOf(tc) === g))
}

/**
 * Roster drift (#226): Roster Groups a Split set has no cases for (a Group
 * added later, or a duplicated course whose Groups changed), and Groups the
 * set has cases for that are no longer on the Roster. Shared never drifts.
 */
export function rosterDrift(
  cases: readonly Grouped[],
  rosterGroups: readonly string[]
): { missing: string[]; offRoster: string[] } {
  if (testSetMode(cases) === "shared") return { missing: [], offRoster: [] }
  const groups = testSetGroups(cases)
  return {
    missing: groupsWithoutCases(cases, rosterGroups).sort(compareGroupKeys),
    offRoster: groups.filter((g) => !rosterGroups.includes(g)),
  }
}

type LoggedCase = Grouped & { input: string; expectedOutput: string; isHidden: boolean; score?: number | null }

/**
 * The log detail for a save (#225): a mode change, and which Groups' cases
 * changed; null when the set is Shared before and after.
 */
export function testSetLogDetail(before: readonly LoggedCase[], after: readonly LoggedCase[]): string | null {
  const wasSplit = testSetMode(before) === "split"
  const key = (cases: readonly LoggedCase[], g: string) =>
    JSON.stringify(
      casesForGroup(cases, g).map((tc) => [tc.input, tc.expectedOutput, tc.isHidden, testCaseScore(tc.score)])
    )
  if (testSetMode(after) === "shared") {
    // Shared → Shared: a plain edit — said, so a TA's save (#228) is never logged blank.
    if (!wasSplit) {
      return before.length > 0 && key(before, SHARED) !== key(after, SHARED)
        ? `test case: แก้ชุดที่ใช้ร่วมกัน (${after.length} ชุด)`
        : null
    }
    // Split → Shared (#226): name the Group whose set was kept, when one was kept as-is.
    const kept = testSetGroups(before).find((g) => key(before, g) === key(after, SHARED))
    return `test case: เปลี่ยนจากแยกตามกลุ่มเป็นใช้ร่วมกัน${kept ? ` (ใช้ชุดของ${groupLabel(kept)})` : ""}`
  }
  const groups = testSetGroups(after)
  if (!wasSplit) return `test case: เปลี่ยนเป็นแยกตามกลุ่ม (${groups.map(groupLabel).join(", ")})`
  const changed = testSetGroups([...before, ...after]).filter((g) => key(before, g) !== key(after, g))
  return changed.length ? `test case แยกตามกลุ่ม: แก้${changed.map(groupLabel).join(", ")}` : null
}
