// Loading the Lab section of the Gradebook / Scorebook (#163) — or the Project
// section (#213): every released Lab of that category with its Counted Lab
// Submissions and manual points, shaped by `scores.ts`. The roster is read once.
import type { Queryable } from "@/lib/db"
import type { CourseRecord } from "@/lib/courses/types"
import type { CategorySettings } from "@/lib/graded-quizzes/category"
import { listLiveRoster } from "@/lib/graded-quizzes/live"
import { listManualReviews } from "./manual-repository"
import { listLabPacks, listLabs, type LabCategory } from "./repository"
import { buildLabSection, type LabScoreInput, type LabSection } from "./scores"
import { listCountedSubmissions } from "./submissions"
import { loadDeductions } from "./deduction-loader"

type ScoreCourse = Pick<CourseRecord, "code" | "year" | "semester" | "labCategory" | "projectCategory">

/**
 * One section: `category` "project" = the Project Milestones and the Project
 * Category Score setting; default the Labs and the Lab one.
 */
export async function loadLabSection(
  db: Queryable,
  course: ScoreCourse,
  opts: { userId?: number; category?: LabCategory; now?: Date } = {}
): Promise<LabSection> {
  return (await loadLabSections(db, course, opts))[opts.category ?? "lab"]
}

/**
 * Both sections — the Labs and the Project Milestones — from one read of the
 * Labs and the roster. `userId` narrows the rows to one Student (their
 * Scorebook); omitted = the whole roster (the Gradebook).
 */
export async function loadLabSections(
  db: Queryable,
  course: ScoreCourse,
  opts: { userId?: number; now?: Date } = {}
): Promise<Record<LabCategory, LabSection>> {
  const now = opts.now ?? new Date()
  const released = (await listLabs(db, course)).filter((l) => l.releasedAt !== null)
  const packs = await listLabPacks(
    db,
    released.map((l) => l.id)
  )
  const labs: (LabScoreInput & { category: LabCategory })[] = []
  for (const lab of released) {
    const versions = packs.get(lab.id)
    if (!versions) continue
    const counted = await listCountedSubmissions(db, lab.id)
    const reviews = await listManualReviews(
      db,
      [...counted.values()].map((s) => s.id)
    )
    labs.push({
      id: lab.id,
      title: lab.title,
      weekNo: lab.weekNo,
      releasedAt: lab.releasedAt,
      category: lab.category,
      pack: versions.current,
      // A Project Milestone's score is after each Student's Milestone Deduction (#220).
      deductions: await loadDeductions(db, course, lab, now, { userId: opts.userId }),
      counted: new Map(
        [...counted].map(([userId, s]) => [
          userId,
          { status: s.status, autoTotal: s.autoTotal, penalties: s.penalties, pack: versions.byVersion.get(s.versionId) ?? versions.current, scores: reviews.get(s.id)?.scores ?? {} },
        ])
      ),
    })
  }
  const roster = await listLiveRoster(db, course)
  const students = roster
    .filter((r) => opts.userId === undefined || r.userId === opts.userId)
    .map(({ userId, idCode, title, name }) => ({ userId, idCode, title, name }))
  const section = (category: LabCategory, settings: CategorySettings) =>
    buildLabSection({ settings, labs: labs.filter((l) => l.category === category), students })
  return { lab: section("lab", course.labCategory), project: section("project", course.projectCategory) }
}
