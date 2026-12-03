// The one rule for confirming a Reset (ล้างการทดสอบ, #205) — the Graded Quiz,
// Pre/Post-test Quiz and Lab resets all ask it. Refused while results are
// released; once any Student has an attempt / submission, the title must be
// typed. Pure and client-safe.

/** What a reset would delete, as its summary read returns it. */
export interface ResetSummary {
  /** The title to type when anyone would lose work. */
  title: string
  /** Results released — reset refused until withdrawn. */
  released: boolean
  /** The Students whose attempts / submissions would be deleted, by Full Name. */
  students: string[]
}

/** Refused while results are released — the button shows it without opening the dialog. */
export const RELEASED_REFUSAL = "ประกาศผลอยู่ — ยกเลิกประกาศผลก่อนจึงล้างได้"

/** Why the reset is refused (Thai), or null when it may go ahead. */
export function resetRefusal(summary: ResetSummary, confirmTitle: unknown): string | null {
  if (summary.released) return RELEASED_REFUSAL
  if (summary.students.length === 0) return null
  return typeof confirmTitle === "string" && confirmTitle.trim() === summary.title.trim()
    ? null
    : `มีนักศึกษาทำแล้ว ${summary.students.length} คน — พิมพ์ชื่อ "${summary.title}" เพื่อยืนยัน`
}

/** The log detail: whose work went, then what else was cleared. */
export function resetLogDetail(students: string[], cleared: string): string {
  const who = students.length > 0 ? `ลบงานของ ${students.join(", ")} (${students.length} คน)` : "ไม่มีงานของนักศึกษา"
  return `ล้างการทดสอบ — ${who}; ${cleared}`
}
