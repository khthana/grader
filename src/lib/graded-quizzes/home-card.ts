// The course home's "Exit Ticket เปิดอยู่" card (#197): a shortcut for a
// Student to type the Access Code while an Exit Ticket's window is open for
// them — not a menu item. Pure and client-safe; the list is the Student's own
// (`student-access.ts#listGradedQuizzesForStudent`, course-scoped).
import { kindRules } from "./kind"
import type { StudentGradedQuizItem } from "./student-view"

/**
 * One card per Graded Quiz of a kind shown on the course home whose window is
 * open now — whatever the Student did in it (code box, ทำต่อ, or ส่งแล้ว).
 */
export const homeCards = (items: StudentGradedQuizItem[]): StudentGradedQuizItem[] =>
  items.filter((q) => kindRules(q.kind).homeCard && q.state === "open")
