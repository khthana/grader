import { groupKeyOf, NO_GROUP } from "@/lib/quizzes/windows"
import { fullName } from "@/lib/users/name"

// The Review queue's find-a-Student rules (#224): search any part of the
// Student ID or name (so the last 4 digits of an ID work), narrow to one Group
// or to unreviewed rows, and order by Student ID — a fixed order, so rows never
// jump after a score is saved.

export interface QueueStudent {
  studentIdCode: string | null
  studentName: string
  studentTitle: string | null
  studentGroup: string | null
  reviewedAt: string | null
}

export interface QueueFilter {
  query: string
  /** null = every Group; NO_GROUP = Students with no Group. */
  group: string | null
  pendingOnly: boolean
}

export function inQueue(s: QueueStudent, { query, group, pendingOnly }: QueueFilter): boolean {
  if (pendingOnly && s.reviewedAt) return false
  if (group !== null && groupKeyOf(s.studentGroup) !== group) return false
  const q = query.trim().toLowerCase()
  if (!q) return true
  const name = fullName({ title: s.studentTitle, name: s.studentName }).toLowerCase()
  return (s.studentIdCode ?? "").toLowerCase().includes(q) || name.includes(q)
}

/** By Student ID; Students without one go last, by name. */
export function compareByStudentId(a: QueueStudent, b: QueueStudent): number {
  if (a.studentIdCode && b.studentIdCode) return a.studentIdCode.localeCompare(b.studentIdCode, "en", { numeric: true })
  if (a.studentIdCode) return -1
  if (b.studentIdCode) return 1
  return a.studentName.localeCompare(b.studentName, "th")
}

// `?group=`: absent = every Group, "none" = ไม่ระบุกลุ่ม, else the Group's name.
// (A Group literally named "none" would read as ไม่ระบุกลุ่ม — roster Groups are
// section numbers, so this is accepted.)
const NONE_PARAM = "none"

export function parseGroupParam(value: string | null): string | null {
  if (!value) return null
  return value === NONE_PARAM ? NO_GROUP : value
}

export function groupParamOf(group: string | null): string | null {
  if (group === null) return null
  return group === NO_GROUP ? NONE_PARAM : group
}
