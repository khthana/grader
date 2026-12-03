// The Reset route pair (#205–#207): GET the summary, POST the reset — the same
// for the Graded Quiz, Pre/Post-test and Lab, which each supply only how to
// find the target, read its summary, delete its work and say what went.
import { NextResponse } from "next/server"
import { getDb, withTransaction, type Queryable } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import type { CourseFeature } from "@/lib/courses/features"
import type { CourseKey } from "@/lib/courses/types"
import { safeLog, type LogAction } from "@/lib/logs"
import { readJsonObject } from "@/lib/quizzes/route-helpers"
import { resetLogDetail, resetRefusal, type ResetSummary } from "./confirm"

type CourseParams = { code: string; year: string; semester: string }

export interface ResetTarget<P extends CourseParams, R> {
  feature: CourseFeature
  /** The course-scoped find — null = 404. */
  find: (db: Queryable, course: CourseKey, params: P) => Promise<{ id: number } | null>
  /** What a reset would delete; locks the target row, so inside the transaction nothing slips past. */
  summary: (db: Queryable, id: number) => Promise<ResetSummary>
  /** Delete the work; runs in the reset's transaction. */
  reset: (tx: Queryable, id: number) => Promise<R>
  action: LogAction
  /** The log's "what else was cleared" (Thai). */
  cleared: (deleted: R) => string
}

const notFound = () => NextResponse.json({ error: "Not found" }, { status: 404 })

/** Manage-only GET (summary) and POST (`{ confirmTitle? }` → reset, or 409 with the summary). */
export function resetRoutes<P extends CourseParams, R>(target: ResetTarget<P, R>) {
  const GET = courseRoute<P>({ manage: true, feature: target.feature }, async (_req, auth, params) => {
    const db = getDb()
    const found = await target.find(db, auth.course, params)
    if (!found) return notFound()
    return NextResponse.json(await target.summary(db, found.id))
  })

  const POST = courseRoute<P>({ manage: true, feature: target.feature }, async (req, auth, params) => {
    const db = getDb()
    const found = await target.find(db, auth.course, params)
    if (!found) return notFound()
    const body = (await readJsonObject(req)) ?? {}

    const result = await withTransaction(async (tx) => {
      const summary = await target.summary(tx, found.id)
      const refused = resetRefusal(summary, body.confirmTitle)
      return refused ? { ok: false as const, refused, summary } : { ok: true as const, summary, deleted: await target.reset(tx, found.id) }
    })
    if (!result.ok) return NextResponse.json({ error: result.refused, ...result.summary }, { status: 409 })

    await safeLog(db, {
      actorId: auth.user.id,
      actorEmail: auth.user.email,
      action: target.action,
      targetId: found.id,
      detail: resetLogDetail(result.summary.students, target.cleared(result.deleted)),
    })
    return NextResponse.json(result.summary)
  })

  return { GET, POST }
}
