// Loading the Graded Quiz report (#145): settle every attempt first (a timeout
// past its deadline is graded on this read), read the score table's inputs,
// then shape it with the pure `report.ts` — or, for a kind whose report is the
// class check (`kindRules#classReport`), `exit-report.ts` (#198).
import type { Queryable } from "@/lib/db"
import type { CourseKey } from "@/lib/courses/types"
import { groupLabel, quizGroups } from "@/lib/quizzes/windows"
import { listEventKinds } from "./event-repository"
import { tallyEvents } from "./events"
import type { GradedQuizContent } from "./import"
import { buildGradedQuizReport, type GradedQuizReport } from "./report"
import { buildExitTicketReport, exitTicketCsv, type ExitTicketReport } from "./exit-report"
import { listVersionNos } from "./repository"
import { loadResultInputs, quizResults } from "./results"
import { listSittingWindows } from "./windows"

type LoadedQuiz = { id: number; content: GradedQuizContent }

/** Every attempt settled at `now`, their scores, and the score table. */
async function loadSettled(db: Queryable, course: CourseKey, quiz: LoadedQuiz, now: Date) {
  const { attempts, scores, roster } = await loadResultInputs(db, course, quiz.id, now)
  return { attempts, scores, results: quizResults({ content: quiz.content, roster, attempts, scores }, now) }
}

/** The Groups the report can narrow to. */
const reportGroups = async (db: Queryable, course: CourseKey, quizId: number) =>
  (await quizGroups(db, course, await listSittingWindows(db, quizId))).map((key) => ({ key, label: groupLabel(key) }))

/** `group` = a Group key ("" = ไม่ระบุกลุ่ม), or null for every Group. */
export async function loadGradedQuizReport(
  db: Queryable,
  course: CourseKey,
  quiz: LoadedQuiz,
  group: string | null,
  now: Date
): Promise<GradedQuizReport> {
  const { attempts, scores, results } = await loadSettled(db, course, quiz, now)
  return buildGradedQuizReport({
    content: quiz.content,
    results,
    attempts,
    scores,
    events: tallyEvents(await listEventKinds(db, quiz.id, { countedOnly: true })),
    versionNos: await listVersionNos(db, quiz.id),
    groups: await reportGroups(db, course, quiz.id),
    group,
  })
}

/** The Exit Ticket report (#198) — `rng` draws the first sample of short answers. */
export async function loadExitTicketReport(
  db: Queryable,
  course: CourseKey,
  quiz: LoadedQuiz,
  group: string | null,
  now: Date,
  rng: () => number = Math.random
): Promise<ExitTicketReport> {
  const { attempts, scores, results } = await loadSettled(db, course, quiz, now)
  return buildExitTicketReport({
    content: quiz.content,
    results,
    attempts,
    scores,
    groups: await reportGroups(db, course, quiz.id),
    group,
    rng,
  })
}

/** The Exit Ticket CSV (#198): every enrolled Student. */
export async function loadExitTicketCsv(
  db: Queryable,
  course: CourseKey,
  quiz: LoadedQuiz,
  now: Date
): Promise<string> {
  const { attempts, results } = await loadSettled(db, course, quiz, now)
  return exitTicketCsv(quiz.content, results, attempts)
}
