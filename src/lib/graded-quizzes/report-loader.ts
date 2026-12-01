// Loading the Graded Quiz report (#145): settle every attempt first (a timeout
// past its deadline is graded on this read), read the score table's inputs,
// then shape it with the pure `report.ts`.
import type { Queryable } from "@/lib/db"
import type { CourseKey } from "@/lib/courses/types"
import { groupLabel, quizGroups } from "@/lib/quizzes/windows"
import { listEventKinds } from "./event-repository"
import { tallyEvents } from "./events"
import type { GradedQuizContent } from "./import"
import { buildGradedQuizReport, type GradedQuizReport } from "./report"
import { listVersionNos } from "./repository"
import { loadResultInputs, quizResults } from "./results"
import { listSittingWindows } from "./windows"

/** `group` = a Group key ("" = ไม่ระบุกลุ่ม), or null for every Group. */
export async function loadGradedQuizReport(
  db: Queryable,
  course: CourseKey,
  quiz: { id: number; content: GradedQuizContent },
  group: string | null,
  now: Date
): Promise<GradedQuizReport> {
  const { attempts, scores, roster } = await loadResultInputs(db, course, quiz.id, now)
  const groups = await quizGroups(db, course, await listSittingWindows(db, quiz.id))
  return buildGradedQuizReport({
    content: quiz.content,
    results: quizResults({ content: quiz.content, roster, attempts, scores }, now),
    attempts,
    scores,
    events: tallyEvents(await listEventKinds(db, quiz.id, { countedOnly: true })),
    versionNos: await listVersionNos(db, quiz.id),
    groups: groups.map((key) => ({ key, label: groupLabel(key) })),
    group,
  })
}
