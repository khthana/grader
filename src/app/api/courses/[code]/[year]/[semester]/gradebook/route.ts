import { NextResponse } from "next/server"
import { getDb } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { isFeatureOn, SCORES_FEATURES } from "@/lib/courses/features"
import { getGradebook } from "@/lib/gradebook/repository"
import { loadGradedQuizSection } from "@/lib/graded-quizzes/scores-loader"

// One section per Feature with scores, null while that Feature is off (#146);
// the route itself exists while either is on.
export const GET = courseRoute({ staff: true, feature: SCORES_FEATURES }, async (_request, auth) => {
  const db = getDb()
  const { course } = auth
  return NextResponse.json({
    gradebook: isFeatureOn(course, "programming") ? await getGradebook(db, course) : null,
    gradedQuiz: isFeatureOn(course, "graded-quiz") ? await loadGradedQuizSection(db, course, new Date()) : null,
  })
})
