// Attempt Events (ADR 0014, #139): things noted during a Graded Attempt for
// staff to weigh — a blocked paste, leaving the page, a wrong Access Code.
// They never change a score. Pure and client-safe: the one list of kinds, what
// a Student's browser may report (never `wrong_code` — only the server notes
// that) and the per-Student tally staff see.

export const ATTEMPT_EVENT_KINDS = ["paste_blocked", "visibility", "wrong_code"] as const
export type AttemptEventKind = (typeof ATTEMPT_EVENT_KINDS)[number]

export const ATTEMPT_EVENT_LABELS: Record<AttemptEventKind, string> = {
  paste_blocked: "วางข้อความ",
  visibility: "สลับหน้าต่าง",
  wrong_code: "รหัสผิด",
}

/** The body a Student's browser sends. */
export type StudentEventBody = { kind: "paste_blocked"; questionId: string } | { kind: "visibility" }

export type StudentEvent =
  | { kind: "paste_blocked"; detail: { questionId: string } }
  | { kind: "visibility"; detail: Record<string, never> }

const QUESTION_ID_MAX = 100

export function parseStudentEvent(body: unknown): { ok: true; event: StudentEvent } | { ok: false; error: string } {
  if (typeof body !== "object" || body === null) return { ok: false, error: "Invalid body" }
  const { kind, questionId } = body as Record<string, unknown>
  if (kind === "visibility") return { ok: true, event: { kind, detail: {} } }
  if (kind === "paste_blocked") {
    if (typeof questionId !== "string" || questionId === "" || questionId.length > QUESTION_ID_MAX) {
      return { ok: false, error: "questionId ต้องเป็นข้อความ" }
    }
    return { ok: true, event: { kind, detail: { questionId } } }
  }
  return { ok: false, error: "ชนิด event ไม่ถูกต้อง" }
}

export type EventCounts = Record<AttemptEventKind, number>

export const noEvents = () => Object.fromEntries(ATTEMPT_EVENT_KINDS.map((k) => [k, 0])) as EventCounts

/** userId → count per kind; a Student with no events has no entry. */
export function tallyEvents(events: { userId: number; kind: AttemptEventKind }[]): Map<number, EventCounts> {
  const counts = new Map<number, EventCounts>()
  for (const e of events) {
    const c = counts.get(e.userId) ?? noEvents()
    c[e.kind]++
    counts.set(e.userId, c)
  }
  return counts
}
