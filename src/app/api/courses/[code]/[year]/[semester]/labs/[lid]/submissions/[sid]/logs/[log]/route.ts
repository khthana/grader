import { NextResponse } from "next/server"
import { getDb } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { resolveSubmissionForManager } from "@/lib/labs/review-route"
import { labNotFound } from "@/lib/labs/route-helpers"

type Params = { code: string; year: string; semester: string; lid: string; sid: string; log: string }

/**
 * One Runner step's full output of a submission's check, as a text file to
 * download (#162) — stdout then stderr, with exit and why it was stopped.
 * Manager only; an unknown step → 404.
 */
export const GET = courseRoute<Params>({ feature: "lab" }, async (_req, auth, params) => {
  const found = await resolveSubmissionForManager(getDb(), auth, params)
  if (found instanceof NextResponse) return found
  const log = (found.record.logs ?? []).find((l) => l.id === params.log)
  if (!log) return labNotFound()
  const head = `# step ${log.id} — exit ${log.exit}${log.killed ? ` (killed: ${log.killed})` : ""}${log.truncated ? " (output truncated)" : ""}`
  const text = [head, "# stdout", log.stdout, "# stderr", log.stderr].join("\n")
  const filename = encodeURIComponent(`submission-${found.record.id}-${log.id}.log`)
  return new NextResponse(text, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": `attachment; filename*=UTF-8''${filename}`,
    },
  })
})
