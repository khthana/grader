import { NextResponse } from "next/server"
import { getDb } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { listCourseGitHubLogins } from "@/lib/github/links"

// The course's linked GitHub usernames, one per line (#210, ADR 0018) — the file
// the instructor feeds to scripts/github-invite.ts on their own machine.
export const GET = courseRoute({ staff: true, feature: "lab" }, async (_request, auth) => {
  const { code, year, semester } = auth.course
  // A course code is free text — keep the header ASCII and unbroken.
  const name = `github-usernames-${code.replace(/[^A-Za-z0-9_-]/g, "_")}-${year}-${semester}.txt`
  const logins = await listCourseGitHubLogins(getDb(), auth.course)
  return new NextResponse(logins.map((l) => `${l}\n`).join(""), {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "no-store",
    },
  })
})
