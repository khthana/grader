// Lab Result Release (#163, SPEC_Lab_Grader §8): a manager releases a Lab's
// results to every Student at once — the manual points and comments in the Lab
// Student View, and the Lab's column in the Gradebook / Scorebook. Releasing
// never blocks; `labReleaseWarnings` is what the manager is told first: a Group
// whose Lab Window still takes submissions or is scheduled to open, Lab
// Extensions not closed yet (#164), and Students whose Counted Lab Submission
// isn't reviewed yet. Releasing again
// keeps the first time (the route). `labReleaseWarnings` is pure.
import type { Queryable } from "@/lib/db"
import type { CourseKey } from "@/lib/courses/types"
import { groupLabel } from "@/lib/quizzes/windows"
import { listEffectiveExtensions, type WindowTimes } from "./extensions"
import type { LabDetail } from "./repository"
import { loadLabReview } from "./review-loader"
import { labWindowState, listLabWindows, type LabWindow } from "./windows"

export function labReleaseWarnings(
  input: { windows: LabWindow[]; extensions: WindowTimes[]; pending: number },
  now: Date
): string[] {
  const warnings: string[] = []
  for (const w of input.windows) {
    const state = labWindowState(w, now)
    if (state === "open") warnings.push(`${groupLabel(w.groupKey)} ยังเปิดรับงานอยู่`)
    else if (state === "late") warnings.push(`${groupLabel(w.groupKey)} ยังรับงานส่งช้าอยู่`)
    else if (state === "not-open" && w.opensAt) warnings.push(`${groupLabel(w.groupKey)} นัดเปิดรับงานไว้แล้ว แต่ยังไม่ถึงเวลา`)
  }
  const extended = input.extensions.filter((e) => labWindowState(e, now) !== "closed").length
  if (extended > 0) warnings.push(`ขยายเวลาส่งให้ ${extended} คน ที่ยังไม่ปิด`)
  if (input.pending > 0) warnings.push(`ยังมีงานที่รอตรวจ ${input.pending} คน`)
  return warnings
}

export interface LabReleaseState {
  releasedAt: string | null
  warnings: string[]
}

/** Whether `lab` is released (as given — the route passes the state it is about to write) and what that warns about. */
export async function loadLabReleaseState(
  db: Queryable,
  course: CourseKey,
  lab: LabDetail,
  now: Date
): Promise<LabReleaseState> {
  const { rows } = await loadLabReview(db, course, lab)
  const pending = rows.filter((r) => r.state === "pending").length
  const windows = await listLabWindows(db, lab.id)
  // Only the roster's — the Students the review table and the Extensions list show.
  const stored = await listEffectiveExtensions(db, course, lab)
  const extensions = rows.flatMap((r) => stored.get(r.userId) ?? [])
  return { releasedAt: lab.releasedAt, warnings: labReleaseWarnings({ windows, extensions, pending }, now) }
}
