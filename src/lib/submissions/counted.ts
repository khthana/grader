// Counted Submission (CONTEXT.md, #223): a Student's latest Submission of a
// Problem — the one that scores and the one staff review. "Latest" = the later
// `submitted_at`, a tie broken by the later id. This is the one definition;
// `getLastSubmission` and `reviewSubmission` use the same keys in SQL
// (`submitted_at DESC, id DESC`).

/** Said wherever staff try to score a Submission that is not the Counted one. */
export const NOT_COUNTED_MESSAGE = "ครั้งนี้ไม่ใช่ครั้งที่นับคะแนน — ให้คะแนนได้ที่การส่งล่าสุด"

export interface SubmissionKey {
  id: number
  userId: number
  submittedAt: string
}

/** Negative when `a` is later than `b` — sorts newest first. */
export function newestFirst(a: SubmissionKey, b: SubmissionKey): number {
  const byTime = new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime()
  return byTime !== 0 ? byTime : b.id - a.id
}

/** One entry per Student: their Counted Submission and all of theirs, newest first. */
export function countedByStudent<T extends SubmissionKey>(subs: T[]): { counted: T; history: T[] }[] {
  const byStudent = new Map<number, T[]>()
  for (const s of subs) {
    const list = byStudent.get(s.userId)
    if (list) list.push(s)
    else byStudent.set(s.userId, [s])
  }
  return [...byStudent.values()].map((list) => {
    const history = [...list].sort(newestFirst)
    return { counted: history[0], history }
  })
}
