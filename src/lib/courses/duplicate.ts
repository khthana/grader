import type { Queryable } from "@/lib/db"
import type { CourseKey, CourseRecord } from "@/lib/courses/types"
import {
  createCourse,
  getCourseByKey,
  listCourseInstructors,
  setCourseInstructors,
} from "@/lib/courses/repository"
import { listWeeks, createWeek } from "@/lib/weeks/repository"
import { toTestCaseInput } from "@/lib/problems/draft"
import {
  listProblems,
  getProblemById,
  getReferenceSolution,
  createProblem,
  setTestCases,
} from "@/lib/problems/repository"
import { createQuiz, getQuizForCourse, listQuizzes } from "@/lib/quizzes/repository"
import { toQuestionDraft } from "@/lib/quizzes/import"
import { copySyllabus } from "@/lib/syllabus/repository"
import { copyMaterials } from "@/lib/materials/repository"
import { copyGradedQuizzes } from "@/lib/graded-quizzes/repository"
import { copyLabs } from "@/lib/labs/copy"
import { copyCheckMilestones } from "@/lib/graded-quizzes/milestone"
import type { RunnerIdentity } from "@/lib/labs/runner"

export type DuplicateResult =
  | { ok: true; course: CourseRecord }
  | { ok: false; reason: "target-exists" | "same-as-source" }

export async function duplicateCourseOffering(
  db: Queryable,
  source: CourseKey,
  target: { year: number; semester: number },
  actorId: number,
  /** The Lab Runner's identity now (null = unknown) — a copied Lab passed on it needs no new Fixtures check (#167). */
  { runnerIdentity = null }: { runnerIdentity?: RunnerIdentity | null } = {}
): Promise<DuplicateResult> {
  if (source.year === target.year && source.semester === target.semester) {
    return { ok: false, reason: "same-as-source" }
  }

  const src = await getCourseByKey(db, source)
  if (!src) {
    // Callers (the duplicate route) authorize the source first, so a missing
    // source is an invariant violation rather than an expected outcome.
    throw new Error(
      `duplicateCourseOffering: source ${source.code}/${source.year}/${source.semester} not found`
    )
  }

  const targetKey = { code: src.code, year: target.year, semester: target.semester }
  if (await getCourseByKey(db, targetKey)) {
    return { ok: false, reason: "target-exists" }
  }

  const course = await createCourse(db, {
    code: src.code,
    year: target.year,
    semester: target.semester,
    nameTh: src.nameTh,
    nameEn: src.nameEn,
    features: src.features,
    program: src.program ?? undefined,
    language: src.language,
    gradedQuizCategory: src.gradedQuizCategory,
    labCategory: src.labCategory,
    projectCategory: src.projectCategory,
  })

  const instructors = await listCourseInstructors(db, source)
  const ids = new Set(instructors.map((i) => i.id))
  ids.add(actorId)
  await setCourseInstructors(db, course, [...ids])

  const weeks = await listWeeks(db, source)
  const weekIdMap = new Map<number, number>()
  for (const week of weeks) {
    const created = await createWeek(db, course, {
      weekNo: week.weekNo,
      topic: week.topic,
      isReleased: false,
    })
    weekIdMap.set(week.id, created.id)
  }

  // listProblems is ordered by (week_no, problem_no); copying in that order lets
  // createProblem's auto-assign reproduce the source's problem_no exactly.
  const problems = await listProblems(db, source)
  for (const p of problems) {
    const detail = await getProblemById(db, p.id)
    if (!detail) continue
    const targetWeekId = weekIdMap.get(detail.weekId)
    if (targetWeekId == null) continue // not a source Week (a pre-#88 cross-course row) — skip
    // Trusted server-side copy: this runs inside the manage:true duplicate route
    // (already authorized), never reaching a Student. The raw read is correct
    // here; request/page paths use getReferenceSolutionForStaff instead.
    const referenceSolution = await getReferenceSolution(db, p.id)
    const created = await createProblem(db, {
      courseCode: course.code,
      courseYear: course.year,
      courseSemester: course.semester,
      weekId: targetWeekId,
      title: detail.title,
      description: detail.description,
      inputSpec: detail.inputSpec,
      outputSpec: detail.outputSpec,
      score: detail.score,
      dueAt: null,
      closeAt: null,
      language: detail.language,
      referenceSolution,
      problemType: detail.problemType,
      functionName: detail.functionName,
      starterCode: detail.starterCode,
      unitTestCode: detail.unitTestCode,
      blacklist: detail.blacklist,
      whitelist: detail.whitelist,
    })
    await setTestCases(db, created.id, detail.testCases.map(toTestCaseInput))
  }

  // Quizzes (#95, ADR 0011): questions, key, explanations and the ไม่ทราบ setting;
  // Week matched by number (unbound stays unbound). Every source Week is mirrored
  // above, so the lookup can't miss for a Quiz whose Week is this course's (#88
  // checks that on write); were it to, the Quiz is kept unbound rather than
  // skipped, since a Quiz's Week is only a label. Round Windows and Attempts are
  // never copied, so every copy starts unlocked.
  for (const record of await listQuizzes(db, source)) {
    const quiz = await getQuizForCourse(db, source, record.id)
    if (!quiz) continue
    await createQuiz(db, course, {
      title: quiz.title,
      description: quiz.description,
      weekId: quiz.weekId === null ? null : (weekIdMap.get(quiz.weekId) ?? null),
      dontKnowEnabled: quiz.dontKnowEnabled,
      questions: quiz.questions.map(toQuestionDraft),
    })
  }

  // Graded Quizzes (#147, ADR 0014): the current Version only; copies start unlocked.
  await copyGradedQuizzes(db, source, course, weekIdMap, actorId)

  // The Syllabus (#103): its whole content as the new term's starting point;
  // staff come from the Course staff copied above.
  await copySyllabus(db, source, course, actorId)

  // Teaching Materials (#112, ADR 0012): all of them, Unplanned included, at the
  // same week + Kind — every copy unpublished until staff publish it again.
  await copyMaterials(db, source, course, actorId)

  // Labs (#167, ADR 0017): each Lab's current Version as Version 1, Week by
  // number; its Fixtures queued unless the source passed on `runnerIdentity`.
  await copyLabs(db, source, course, { weekIds: weekIdMap, actorId, live: runnerIdentity })
  // Milestone Checks (#219): tied again to the copied Labs, by week and title.
  await copyCheckMilestones(db, source, course)

  return { ok: true, course }
}
