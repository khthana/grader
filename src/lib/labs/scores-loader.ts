// Loading the Lab section of the Gradebook / Scorebook (#163): every released
// Lab's Counted Lab Submissions with their manual points, shaped by `scores.ts`.
// The roster is read once.
import type { Queryable } from "@/lib/db"
import type { CourseRecord } from "@/lib/courses/types"
import { listLiveRoster } from "@/lib/graded-quizzes/live"
import { listManualReviews } from "./manual-repository"
import { listLabPacks, listLabs } from "./repository"
import { buildLabSection, type LabScoreInput, type LabSection } from "./scores"
import { listCountedSubmissions } from "./submissions"

/** `userId` narrows the rows to one Student (their Scorebook); omitted = the whole roster (the Gradebook). */
export async function loadLabSection(
  db: Queryable,
  course: Pick<CourseRecord, "code" | "year" | "semester" | "labCategory">,
  opts: { userId?: number } = {}
): Promise<LabSection> {
  const released = (await listLabs(db, course)).filter((l) => l.releasedAt !== null)
  const packs = await listLabPacks(
    db,
    released.map((l) => l.id)
  )
  const labs: LabScoreInput[] = []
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
      pack: versions.current,
      counted: new Map(
        [...counted].map(([userId, s]) => [
          userId,
          { status: s.status, autoTotal: s.autoTotal, pack: versions.byVersion.get(s.versionId) ?? versions.current, scores: reviews.get(s.id)?.scores ?? {} },
        ])
      ),
    })
  }
  const roster = await listLiveRoster(db, course)
  const students = roster
    .filter((r) => opts.userId === undefined || r.userId === opts.userId)
    .map(({ userId, idCode, title, name }) => ({ userId, idCode, title, name }))
  return buildLabSection({ settings: course.labCategory, labs, students })
}
