import { NextResponse } from "next/server"
import { currentVersionOf } from "@/lib/labs/repository"
import { getDb, withTransaction } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { studentLabPage } from "@/lib/labs/student-access"
import { resolveLabForStudent } from "@/lib/labs/student-route"
import { createLabSubmission } from "@/lib/labs/submissions"
import { readLabFiles } from "@/lib/labs/upload"
import { takesSubmissions } from "@/lib/labs/windows"

type Params = { code: string; year: string; semester: string; lid: string }

/** The multipart body a Lab upload may be: every pack file at its limit, plus the envelope. */
const MAX_BODY_BYTES = 10 * 1024 * 1024

/**
 * The request body, or null once it passes `max` bytes — read as a stream, so
 * a body sent without (or lying about) its content-length is never buffered whole.
 */
async function readCappedBody(req: Request, max: number): Promise<Uint8Array<ArrayBuffer> | null> {
  if (Number(req.headers.get("content-length") ?? 0) > max) return null
  if (!req.body) return new Uint8Array(new ArrayBuffer(0))
  const chunks: Uint8Array[] = []
  let size = 0
  const reader = req.body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > max) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
  const out = new Uint8Array(new ArrayBuffer(size))
  let at = 0
  for (const c of chunks) {
    out.set(c, at)
    at += c.byteLength
  }
  return out
}

/**
 * A Student's Lab Submission: multipart, one field per file the pack names
 * (field name = the pack's file name; stored under that name whatever the
 * upload was called). Refused (403) before the window opens or after its Close
 * Date; after the Due Date accepted and marked late. Each file checked by
 * `readLabFiles` (400 with every problem). Stored at the server's time with a
 * sha256 per file and queued — an earlier submission still waiting is
 * superseded and this one takes its place. 201 = the Lab page as the Student sees it.
 */
export const POST = courseRoute<Params>({ feature: "lab" }, async (req, auth, { lid }) => {
  const db = getDb()
  const now = new Date()
  const student = await resolveLabForStudent(db, auth, lid, now, { notOpen: "forbidden" })
  if (student instanceof NextResponse) return student
  if (!takesSubmissions(student.state)) {
    return NextResponse.json({ error: "Lab นี้ปิดรับงานแล้ว", state: student.state }, { status: 403 })
  }
  // Submissions go to the current Version (a newer one takes over only once its
  // Fixtures pass, #165); refused while the current one hasn't passed (Version 1
  // still being checked or failed).
  const current = currentVersionOf(student.lab)
  if (current.fixturesStatus !== "passed") {
    return NextResponse.json({ error: "Lab นี้ยังไม่พร้อมรับงาน — รอผู้สอนตรวจ Lab", reason: "not-verified" }, { status: 403 })
  }
  const body = await readCappedBody(req, MAX_BODY_BYTES)
  if (!body) return NextResponse.json({ error: "ไฟล์ใหญ่เกินไป" }, { status: 413 })
  const form = await new Response(body, { headers: { "content-type": req.headers.get("content-type") ?? "" } })
    .formData()
    .catch(() => null)
  const uploads = new Map<string, Uint8Array>()
  for (const f of current.pack.files) {
    const value = form?.get(f.name)
    if (value instanceof File) uploads.set(f.name, new Uint8Array(await value.arrayBuffer()))
  }
  const read = readLabFiles(current.pack.files, uploads)
  if (!read.ok) return NextResponse.json({ error: "ไฟล์ที่ส่งใช้ไม่ได้", errors: read.errors }, { status: 400 })

  await withTransaction((tx) =>
    createLabSubmission(tx, {
      labId: student.lab.id,
      versionId: current.id,
      userId: auth.user.id,
      files: read.files,
      submittedAt: now,
      isLate: student.state === "late",
    })
  )
  return NextResponse.json(await studentLabPage(db, student, auth.user.id), { status: 201 })
})
