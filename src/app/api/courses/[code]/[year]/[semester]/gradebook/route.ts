import { NextResponse } from "next/server"
import { getDb } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { isFeatureOn, SCORES_FEATURES } from "@/lib/courses/features"
import { getGradebook } from "@/lib/gradebook/repository"
import { loadGradedQuizSection } from "@/lib/graded-quizzes/scores-loader"
import { loadLabSections } from "@/lib/labs/scores-loader"
import { labViewer } from "@/lib/labs/student-access"

// One section per Feature with scores, null while that Feature is off (#146);
// the route itself exists while any is on. The Lab section (#163) is the
// managers' only — a TA has no rights in Labs — and so is the Project section
// (#213), the Labs marked as Project Milestones.
export const GET = courseRoute({ staff: true, feature: SCORES_FEATURES }, async (_request, auth) => {
  const db = getDb()
  const { course } = auth
  const labs = isFeatureOn(course, "lab") && labViewer(auth) === "manager" ? await loadLabSections(db, course) : null
  return NextResponse.json({
    gradebook: isFeatureOn(course, "programming") ? await getGradebook(db, course) : null,
    gradedQuiz: isFeatureOn(course, "graded-quiz") ? await loadGradedQuizSection(db, course, new Date()) : null,
    lab: labs?.lab ?? null,
    project: labs?.project ?? null,
  })
})
