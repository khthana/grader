import { type NextRequest, NextResponse } from "next/server"
import type { Queryable } from "@/lib/db"
import type { CourseKey, CourseRecord } from "@/lib/courses/types"
import { parseId } from "@/lib/quizzes/route-helpers"
import { parseLabPack, type LabPackResult } from "./pack"
import { getLabForCourse } from "./repository"
import { listLiveRoster } from "@/lib/graded-quizzes/live"
import {
  extensionRows,
  listLabExtensions,
  listTeamExtensions,
  overriddenByTeam,
  teamExtensionRows,
  withGroupLabel,
  type LabTeamOption,
} from "./extensions"
import { listTeams, type Team } from "@/lib/teams/repository"
import { fullName } from "@/lib/users/name"

/** A Lab Pack zip an instructor may upload. The pack's files themselves are checked by `parseLabPack`. */
export const MAX_PACK_BYTES = 20 * 1024 * 1024

export const labNotFound = () => NextResponse.json({ error: "Not found" }, { status: 404 })

export const forbidden = (error: string) => NextResponse.json({ error }, { status: 403 })

/** What a Lab route needs of `courseRoute`'s auth. */
export type LabAuth = { course: CourseRecord; user: { id: number }; staff: boolean; manager: boolean }

/** The Lab named by the `lid` route param, if it is this course's. */
export async function findLabForCourse(db: Queryable, course: CourseKey, lid: string) {
  const id = parseId(lid)
  return id === null ? null : getLabForCourse(db, course, id)
}

type ParsedUpload = Extract<LabPackResult, { ok: true }>

/**
 * A multipart upload (`file` = the zip, optional `weekId`) parsed as a Lab Pack:
 * the pack and the raw Week field, or the 400 / 413 to send — a broken pack
 * gives every error with its path.
 */
export async function readPackUpload(
  req: NextRequest
): Promise<{ ok: true; parsed: ParsedUpload; weekField: FormDataEntryValue | null } | { ok: false; response: NextResponse }> {
  const refuse = (status: number, error: string, errors?: { path: string; message: string }[]) => ({
    ok: false as const,
    response: NextResponse.json(errors ? { error, errors } : { error }, { status }),
  })
  // Room for the multipart envelope around a zip at the size limit.
  if (Number(req.headers.get("content-length") ?? 0) > MAX_PACK_BYTES + 1024 * 1024) {
    return refuse(413, "ไฟล์ใหญ่เกิน 20 MB")
  }
  const form = await req.formData().catch(() => null)
  const file = form?.get("file")
  if (!(file instanceof File)) return refuse(400, "ไม่พบไฟล์ที่อัปโหลด")
  if (file.size > MAX_PACK_BYTES) return refuse(413, "ไฟล์ใหญ่เกิน 20 MB")
  const parsed = parseLabPack(new Uint8Array(await file.arrayBuffer()))
  if (!parsed.ok) return refuse(400, "Lab Pack ใช้ไม่ได้", parsed.errors)
  return { ok: true, parsed, weekField: form!.get("weekId") }
}

/** A form's Week field: absent or "" → null, a positive integer → its id, else invalid. */
export function parseWeekField(value: FormDataEntryValue | null): { ok: true; weekId: number | null } | { ok: false } {
  if (value === null || value === "") return { ok: true, weekId: null }
  const id = typeof value === "string" ? parseId(value) : null
  return id === null ? { ok: false } : { ok: true, weekId: id }
}

/** The Lab's Extensions + the roster to pick a Student from — what every Lab Extension route answers (#164). */
export async function extensionsResponse(db: Queryable, course: CourseKey, lab: { id: number; category: string }, now: Date) {
  const roster = await listLiveRoster(db, course)
  return NextResponse.json({
    extensions: extensionRows(roster, await listLabExtensions(db, lab.id), now, await overriddenByTeam(db, course, lab)),
    students: roster.map(withGroupLabel),
  })
}

/** A Team as the Team Extensions list names it (#218). */
export const labTeamOption = (t: Team): LabTeamOption => ({
  teamId: t.id,
  teamNo: t.teamNo,
  members: t.members.map((m) => `${m.sid ? `${m.sid} ` : ""}${fullName({ title: m.title, name: m.name })}`).join(", "),
  groupLabel: [...new Set(t.members.map((m) => m.groupLabel))].join(", "),
})

/** A Lab's Team Extensions (#218) and the course's Teams to choose from. */
export async function teamExtensionsResponse(db: Queryable, course: CourseKey, labId: number, now: Date) {
  const teams = (await listTeams(db, course)).map(labTeamOption)
  return NextResponse.json({
    extensions: teamExtensionRows(teams, await listTeamExtensions(db, labId), now),
    teams,
  })
}
