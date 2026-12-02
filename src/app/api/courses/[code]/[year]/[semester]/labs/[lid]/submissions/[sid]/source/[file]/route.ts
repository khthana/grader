import { NextResponse } from "next/server"
import { getDb } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { labNotFound } from "@/lib/labs/route-helpers"
import { resolveSubmissionFor } from "@/lib/labs/student-route"

type Params = { code: string; year: string; semester: string; lid: string; sid: string; file: string }

/**
 * One file of a Lab Submission as plain text (`nosniff`, so a browser never
 * runs it as HTML) — its owner or a manager; anyone else's → 404.
 */
export const GET = courseRoute<Params>({ feature: "lab" }, async (_req, auth, params) => {
  const found = await resolveSubmissionFor(getDb(), auth, params, new Date())
  if (found instanceof NextResponse) return found
  const file = Object.hasOwn(found.submission.files, params.file) ? found.submission.files[params.file] : null
  if (!file) return labNotFound()
  return new NextResponse(file.text, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(params.file)}`,
    },
  })
})
