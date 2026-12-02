import { NextResponse } from "next/server"
import { getDb, withTransaction } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { safeLog } from "@/lib/logs"
import { addLabVersion, getLabForCourse } from "@/lib/labs/repository"
import { findLabForCourse, labNotFound, readPackUpload } from "@/lib/labs/route-helpers"

type Params = { code: string; year: string; semester: string; lid: string }

/**
 * Upload a new Lab Pack zip (multipart `file`) into a Lab as its next Version
 * (#165): saved with its Fixtures pending and a Fixtures run queued. It
 * becomes current only once they pass — then every Counted Lab Submission is
 * regraded on it (the lab-worker); one that fails leaves the old Version in use.
 */
export const POST = courseRoute<Params>({ manage: true, feature: "lab" }, async (req, auth, { lid }) => {
  const db = getDb()
  const lab = await findLabForCourse(db, auth.course, lid)
  if (!lab) return labNotFound()
  const upload = await readPackUpload(req)
  if (!upload.ok) return upload.response

  const { versionNo } = await withTransaction((tx) =>
    addLabVersion(tx, lab.id, { bundle: upload.parsed, createdBy: auth.user.id })
  )
  await safeLog(db, {
    actorId: auth.user.id,
    actorEmail: auth.user.email,
    action: "lab.update",
    targetId: lab.id,
    detail: `${lab.title}: อัปโหลด version ${versionNo} (รอตรวจ fixtures)`,
  })
  return NextResponse.json(
    { lab: await getLabForCourse(db, auth.course, lab.id), versionNo, notices: upload.parsed.notices },
    { status: 201 }
  )
})
