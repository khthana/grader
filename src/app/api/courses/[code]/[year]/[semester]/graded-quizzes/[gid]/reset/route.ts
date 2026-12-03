import { findGradedQuizForCourse } from "@/lib/graded-quizzes/route-helpers"
import { gradedResetSummary, resetGradedQuiz } from "@/lib/graded-quizzes/reset"
import { resetRoutes } from "@/lib/reset/route"

type Params = { code: string; year: string; semester: string; gid: string }

/**
 * Manager: Reset (ล้างการทดสอบ, #205) a Graded Quiz — GET the summary, POST
 * `{ confirmTitle? }` deletes every attempt, window, Make-up and lockout;
 * refused while results are released (`lib/reset/route.ts`).
 */
export const { GET, POST } = resetRoutes<Params, { windows: number }>({
  feature: "graded-quiz",
  find: (db, course, { gid }) => findGradedQuizForCourse(db, course, gid),
  summary: gradedResetSummary,
  reset: resetGradedQuiz,
  action: "graded-quiz.reset",
  cleared: ({ windows }) => `ล้างเวลาเปิด–ปิด ${windows} กลุ่ม, สอบย้อนหลังและการล็อกรหัส`,
})
