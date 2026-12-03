import { findQuizForCourse } from "@/lib/quizzes/route-helpers"
import { quizResetSummary, resetQuiz } from "@/lib/quizzes/reset"
import { resetRoutes } from "@/lib/reset/route"

type Params = { code: string; year: string; semester: string; qid: string }

/**
 * Manager: Reset (ล้างการทดสอบ, #206) a Pre/Post-test — GET the summary, POST
 * `{ confirmTitle? }` deletes both rounds' attempts and windows (`lib/reset/route.ts`).
 */
export const { GET, POST } = resetRoutes<Params, { windows: number }>({
  feature: "quizzes",
  find: (db, course, { qid }) => findQuizForCourse(db, course, qid),
  summary: quizResetSummary,
  reset: resetQuiz,
  action: "quiz.reset",
  cleared: ({ windows }) => `ล้างเวลาเปิด–ปิด Pre/Post ${windows} ช่วง`,
})
