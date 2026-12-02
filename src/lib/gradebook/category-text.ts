// The words of each Category Score section of the Gradebook / Scorebook — the
// Graded Quiz one (#146) and the Lab one (#163) share one table and one export
// sheet (`CategorySection` = `graded-quizzes/scores.ts#GradedQuizSection`), and
// differ only in these. Client-safe.

export type CategoryKind = "graded-quiz" | "lab"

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

export const CATEGORY_TEXT: Record<CategoryKind, CategoryText> = {
  "graded-quiz": {
    heading: "แบบทดสอบย่อย",
    item: "แบบทดสอบย่อย",
    empty: "ยังไม่มีแบบทดสอบย่อยที่ประกาศผล",
    absent: "ไม่ได้สอบ",
    missingRule: "ขาดสอบ = 0%",
    waiting: "ข้อตอบสั้นที่รอตรวจ",
  },
  lab: {
    heading: "ปฏิบัติการ (Lab)",
    item: "Lab",
    empty: "ยังไม่มี Lab ที่ประกาศผล",
    absent: "ไม่ได้ส่ง",
    missingRule: "ไม่ส่ง = 0%",
    waiting: "ข้อที่ผู้สอนยังไม่ตรวจ",
  },
}
