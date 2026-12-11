// Which Teams have sent each GitHub Milestone (#217): the Teams page's filter
// "ยังไม่ส่ง" — the platform never sends for a Team, so staff chase the ones
// that haven't. A Team has sent a Milestone once any member pressed ส่งงาน
// for it, whatever came of the check.
import type { Queryable } from "@/lib/db"
import type { CourseKey } from "@/lib/courses/types"
import { isGitHubPack } from "./pack"
import { listLabPacks, listLabs } from "./repository"

export interface MilestoneSends {
  labId: number
  title: string
  tagName: string
  /** The Teams with at least one send of it. */
  sentTeamIds: number[]
}

/** The course's Labs sent from GitHub, in Lab order, each with the Teams that have sent it. */
export async function listMilestoneSends(db: Queryable, course: CourseKey): Promise<MilestoneSends[]> {
  const labs = await listLabs(db, course)
  const packs = await listLabPacks(
    db,
    labs.map((l) => l.id)
  )
  const milestones = labs.flatMap((lab) => {
    const pack = packs.get(lab.id)?.current
    return pack && isGitHubPack(pack) ? [{ labId: lab.id, title: lab.title, tagName: pack.github.tagName, sentTeamIds: [] as number[] }] : []
  })
  if (milestones.length === 0) return []
  const placeholders = milestones.map((_, i) => `$${i + 1}::int`).join(", ")
  const { rows } = await db.query<{ lab_id: number; team_id: number }>(
    `SELECT DISTINCT lab_id, team_id FROM lab_submissions WHERE team_id IS NOT NULL AND lab_id IN (${placeholders})`,
    milestones.map((m) => m.labId)
  )
  const byLab = new Map(milestones.map((m) => [m.labId, m]))
  for (const r of rows) byLab.get(r.lab_id)?.sentTeamIds.push(r.team_id)
  return milestones
}
