// The words of each Category Score section of the Gradebook / Scorebook — the
// Graded Quiz one (#146), the Lab one (#163) and the Project one (#213) share one table and one export
// sheet (`CategorySection` = `graded-quizzes/scores.ts#GradedQuizSection`), and
// differ only in these. Client-safe.

export type CategoryKind = "graded-quiz" | "lab" | "project"

export interface CategoryText {
  /** Section heading, and the export sheet's name. */
  heading: string
  /** The column header of one item in the Scorebook. */
  item: string
  /** Nothing released yet. */
  empty: string
  /** A Student with nothing counted for one item (0% in the Category Score). */
  absent: string
  /** How a missing one counts, e.g. "ขาดสอบ = 0%". */
  missingRule: string
  /** What is still waiting when the Category Score isn't final. */
  waiting: string
}

/**
 * Whether a section is shown: the Project one only once a Project Milestone is
 * released (most Lab courses have none, #213); the others always, so their
 * "nothing released yet" note shows.
 */
export const categorySectionShown = (kind: CategoryKind, section: { quizzes: readonly unknown[] }) =>
  kind !== "project" || section.quizzes.length > 0

export const CATEGORY_TEXT: Record<CategoryKind, CategoryText> = {
  "graded-quiz": {
    heading: "Quiz",
    item: "Quiz",
    empty: "ยังไม่มี Quiz ที่ประกาศผล",
    absent: "ไม่ได้สอบ",
    missingRule: "ขาดสอบ = 0%",
    waiting: "ข้อตอบสั้นที่รอตรวจ",
  },
  lab: {
    heading: "Lab",
    item: "Lab",
    empty: "ยังไม่มี Lab ที่ประกาศผล",
    absent: "ไม่ได้ส่ง",
    missingRule: "ไม่ส่ง = 0%",
    waiting: "ข้อที่ผู้สอนยังไม่ตรวจ",
  },
  project: {
    heading: "Project",
    item: "Milestone",
    empty: "ยังไม่มีงานโปรเจกต์ที่ประกาศผล",
    absent: "ไม่ได้ส่ง",
    missingRule: "ไม่ส่ง = 0%",
    waiting: "ข้อที่ผู้สอนยังไม่ตรวจ",
  },
}
