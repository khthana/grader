import { NextResponse } from "next/server"
import { getDb } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { getProblemForCourse } from "@/lib/problems/repository"
import { getSubmission, reviewSubmission } from "@/lib/submissions/repository"
import { NOT_COUNTED_MESSAGE } from "@/lib/submissions/counted"
import { safeLog } from "@/lib/logs"
import { studentLogName } from "@/lib/labs/review-route"

export const GET = courseRoute<{
  code: string
  year: string
  semester: string
  pid: string
  sid: string
}>(
  // Returns another student's code — the course's staff only (ADR 0005).
  { staff: true, feature: "programming" },
  async (_request, auth, { pid, sid }) => {
    const problemId = Number.parseInt(pid, 10)
    const submissionId = Number.parseInt(sid, 10)
    if (!Number.isFinite(problemId) || !Number.isFinite(submissionId)) {
      return NextResponse.json({ error: "Not found" }, { status: 404 })
    }

    const db = getDb()
    const problem = await getProblemForCourse(db, auth.course, problemId)
    if (!problem) {
      return NextResponse.json({ error: "Not found" }, { status: 404 })
    }

    const submission = await getSubmission(db, submissionId)
    if (!submission || submission.problemId !== problemId) {
      return NextResponse.json({ error: "Not found" }, { status: 404 })
    }

    return NextResponse.json({ submission })
  }
)

export const PUT = courseRoute<{
  code: string
  year: string
  semester: string
  pid: string
  sid: string
}>(
  // The course's staff score — a TA like the Instructor; every change is logged.
  { staff: true, feature: "programming" },
  async (request, auth, { pid, sid }) => {
    const problemId = Number.parseInt(pid, 10)
    const submissionId = Number.parseInt(sid, 10)
    if (!Number.isFinite(problemId) || !Number.isFinite(submissionId)) {
      return NextResponse.json({ error: "Not found" }, { status: 404 })
    }

    const db = getDb()
    const problem = await getProblemForCourse(db, auth.course, problemId)
    if (!problem) {
      return NextResponse.json({ error: "Not found" }, { status: 404 })
    }

    const body = (await request.json().catch(() => ({}))) as { manualScore?: number | null }
    const manualScore = body.manualScore !== undefined ? body.manualScore : null

    if (typeof manualScore === "number" && (manualScore < 0 || manualScore > problem.score)) {
      return NextResponse.json(
        { error: `manual_score ต้องอยู่ระหว่าง 0–${problem.score}` },
        { status: 400 }
      )
    }

    const before = await getSubmission(db, submissionId)
    // Scoped write: 404 unless this submission belongs to the problem (#72);
    // 409 when it does but is not the Student's Counted Submission (#223) — a
    // score there would never count. Scores already on earlier ones are kept.
    const submission = await reviewSubmission(db, { id: submissionId, problemId }, {
      manualScore: typeof manualScore === "number" ? manualScore : null,
      reviewedBy: auth.user.id,
    })
    if (!before || before.problemId !== problemId) {
      return NextResponse.json({ error: "Not found" }, { status: 404 })
    }
    if (!submission) {
      return NextResponse.json({ error: NOT_COUNTED_MESSAGE }, { status: 409 })
    }

    await safeLog(db, {
      actorId: auth.user.id,
      actorEmail: auth.user.email,
      action: "problem.score",
      targetId: problem.id,
      detail: `ตรวจ ${await studentLogName(db, submission.userId)} (submission ${submission.id}) "${problem.title}": ${scoreLabel(before.manualScore)} → ${scoreLabel(submission.manualScore)}`,
    })
    return NextResponse.json({ submission })
  }
)

/** A manual score in the log; none = the auto-grade counts. */
const scoreLabel = (score: number | null) => (score === null ? "คะแนนอัตโนมัติ" : String(score))
