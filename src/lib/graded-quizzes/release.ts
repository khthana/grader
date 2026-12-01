// Result Release (ADR 0014, #140): staff release a Graded Quiz's results to
// every Student at once. Releasing never blocks — `releaseWarnings` is what
// staff are told first: a Group whose window is still open or scheduled (its
// Students have not sat yet, and the key would reach them) or a Make-up Sitting
// open or scheduled (#143), and short answers
// nobody has scored. `releaseWarnings` is pure; `loadReleaseState` settles
// every attempt first, so a timeout past its deadline counts as graded.
import type { Queryable } from "@/lib/db"
import { groupLabel } from "@/lib/quizzes/windows"
import { listQuizScores, settleQuiz } from "./grading-repository"
import { sittingState } from "./sitting"
import { listSittingWindows, type SittingWindow } from "./windows"
import { listMakeups, type NamedMakeup } from "./makeup-repository"

/** A Make-up Sitting as the release warning names it — by the Student's Full Name (#143). */
type ReleaseMakeup = Pick<NamedMakeup, "name" | "opensAt" | "closesAt">

export function releaseWarnings(
  input: { windows: SittingWindow[]; makeups?: ReleaseMakeup[]; pendingShort: number },
  now: Date
): string[] {
  const warnings: string[] = []
  for (const w of input.windows) {
    const state = sittingState(w, now)
    if (state === "open") warnings.push(`${groupLabel(w.groupKey)} ยังเปิดสอบอยู่`)
    else if (state === "not-open" && w.opensAt) {
      warnings.push(`${groupLabel(w.groupKey)} นัดเปิดสอบไว้แล้ว แต่ยังไม่ถึงเวลา`)
    }
  }
  for (const m of input.makeups ?? []) {
    const state = sittingState(m, now)
    if (state === "open") warnings.push(`สอบย้อนหลังของ ${m.name} ยังเปิดอยู่`)
    else if (state === "not-open") warnings.push(`สอบย้อนหลังของ ${m.name} นัดไว้แล้ว แต่ยังไม่ถึงเวลา`)
  }
  if (input.pendingShort > 0) warnings.push(`ยังมีคำตอบข้อตอบสั้นที่ยังไม่ตรวจ ${input.pendingShort} คำตอบ`)
  return warnings
}

export interface ReleaseState {
  releasedAt: string | null
  warnings: string[]
}

export async function loadReleaseState(
  db: Queryable,
  quiz: { id: number; releasedAt: string | null },
  now: Date
): Promise<ReleaseState> {
  await settleQuiz(db, quiz.id, now)
  const scores = [...(await listQuizScores(db, quiz.id)).values()].flat()
  const pendingShort = scores.filter((s) => s.points === null).length
  const warnings = releaseWarnings(
    { windows: await listSittingWindows(db, quiz.id), makeups: await listMakeups(db, quiz.id), pendingShort },
    now
  )
  return { releasedAt: quiz.releasedAt, warnings }
}
