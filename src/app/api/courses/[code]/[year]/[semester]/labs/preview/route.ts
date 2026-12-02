import { NextResponse } from "next/server"
import { courseRoute } from "@/lib/courses/route"
import { readPackUpload } from "@/lib/labs/route-helpers"

/** Parse a Lab Pack zip without saving — what an upload would create, or every error by path. */
export const POST = courseRoute({ manage: true, feature: "lab" }, async (req) => {
  const upload = await readPackUpload(req)
  if (!upload.ok) return upload.response
  const { pack, overlay, fixtures, notices } = upload.parsed
  return NextResponse.json({
    pack,
    overlayFiles: Object.keys(overlay).sort(),
    fixtureNames: fixtures.map((f) => f.name),
    notices,
  })
})
