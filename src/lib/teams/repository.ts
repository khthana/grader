// Teams of a Course (#211). Reads and writes only — the rules (size, Group,
// one Team per Course) are teams/rules.ts; the routes check them first, and
// team_members' unique (course, user) key backs the last one.
import type { Queryable } from "@/lib/db"
import type { CourseKey } from "@/lib/courses/types"
import { teamGroupLabel } from "./rules"

export interface TeamMember {
  userId: number
  sid: string | null
  title: string | null
  name: string
  /** The member's current Group on the roster; null = none (or no longer enrolled). */
  group: string | null
  /** The Group as pages name it ("กลุ่ม 1" / "ไม่ระบุกลุ่ม") — teams/rules.ts#teamGroupLabel. */
  groupLabel: string
  githubLogin: string | null
}

/** The Team's registered GitHub repository (#212). */
export interface TeamRepository {
  owner: string
  name: string
}

export interface Team {
  id: number
  teamNo: number
  members: TeamMember[]
  repository: TeamRepository | null
}

interface Row {
  id: number
  team_no: number
  user_id: number | null
  sid: string | null
  title_th: string | null
  name: string | null
  study_group: string | null
  github_login: string | null
  repo_owner: string | null
  repo_name: string | null
}

const COURSE = `t.course_code = $1 AND t.course_year = $2::int AND t.course_semester = $3::int`
const keyParams = (key: CourseKey) => [key.code, key.year, key.semester]

async function queryTeams(db: Queryable, key: CourseKey, extra = "", params: unknown[] = []): Promise<Team[]> {
  const { rows } = await db.query<Row>(
    `SELECT t.id, t.team_no, m.user_id, u.id_code AS sid, u.title_th, u.name, e.study_group, g.github_login,
            r.owner AS repo_owner, r.name AS repo_name
       FROM teams t
       LEFT JOIN team_repositories r ON r.team_id = t.id
       LEFT JOIN team_members m ON m.team_id = t.id
       LEFT JOIN users u ON u.id = m.user_id
       LEFT JOIN enrollments e ON e.user_id = m.user_id AND e.course_code = t.course_code
            AND e.course_year = t.course_year AND e.course_semester = t.course_semester
       LEFT JOIN github_links g ON g.user_id = m.user_id
      WHERE ${COURSE} ${extra}
      ORDER BY t.team_no, u.id_code, u.name`,
    [...keyParams(key), ...params]
  )
  const teams = new Map<number, Team>()
  for (const r of rows) {
    const team = teams.get(r.id) ?? {
      id: r.id,
      teamNo: r.team_no,
      members: [],
      repository: r.repo_owner !== null && r.repo_name !== null ? { owner: r.repo_owner, name: r.repo_name } : null,
    }
    teams.set(r.id, team)
    if (r.user_id !== null) {
      team.members.push({
        userId: r.user_id,
        sid: r.sid,
        title: r.title_th,
        name: r.name ?? "",
        group: r.study_group,
        groupLabel: teamGroupLabel(r.study_group),
        githubLogin: r.github_login,
      })
    }
  }
  return [...teams.values()]
}

export function listTeams(db: Queryable, key: CourseKey): Promise<Team[]> {
  return queryTeams(db, key)
}

export async function getTeam(db: Queryable, key: CourseKey, teamId: number): Promise<Team | null> {
  return (await queryTeams(db, key, "AND t.id = $4::int", [teamId]))[0] ?? null
}

/** The Team a Student is in, in this Course — null when none. */
export async function getTeamOf(db: Queryable, key: CourseKey, userId: number): Promise<Team | null> {
  const { rows } = await db.query<{ team_id: number }>(
    `SELECT team_id FROM team_members
      WHERE course_code = $1 AND course_year = $2::int AND course_semester = $3::int AND user_id = $4::int`,
    [...keyParams(key), userId]
  )
  return rows.length === 0 ? null : getTeam(db, key, rows[0].team_id)
}

/** Whether the Course has any Team yet — before staff make Teams, a Student is not told they lack one. */
export async function courseHasTeams(db: Queryable, key: CourseKey): Promise<boolean> {
  const { rows } = await db.query(`SELECT 1 FROM teams t WHERE ${COURSE} LIMIT 1`, keyParams(key))
  return rows.length > 0
}

/** Creates one Team per list, numbered after the Course's highest; returns their numbers. */
export async function createTeams(db: Queryable, key: CourseKey, memberLists: readonly number[][]): Promise<number[]> {
  const { rows } = await db.query<{ max: number | null }>(
    `SELECT MAX(team_no) AS max FROM teams t WHERE ${COURSE}`,
    keyParams(key)
  )
  let next = (rows[0]?.max ?? 0) + 1
  const numbers: number[] = []
  for (const userIds of memberLists) {
    const team = await db.query<{ id: number }>(
      `INSERT INTO teams (course_code, course_year, course_semester, team_no) VALUES ($1, $2::int, $3::int, $4::int) RETURNING id`,
      [...keyParams(key), next]
    )
    for (const userId of userIds) await addTeamMember(db, key, team.rows[0].id, userId)
    numbers.push(next++)
  }
  return numbers
}

export async function addTeamMember(db: Queryable, key: CourseKey, teamId: number, userId: number): Promise<void> {
  await db.query(
    `INSERT INTO team_members (team_id, user_id, course_code, course_year, course_semester)
     VALUES ($1::int, $2::int, $3, $4::int, $5::int)`,
    [teamId, userId, ...keyParams(key)]
  )
}

/** Takes a Student out of their Team; a Team left empty is deleted. */
export async function removeTeamMember(db: Queryable, key: CourseKey, userId: number): Promise<void> {
  const { rows } = await db.query<{ team_id: number }>(
    `DELETE FROM team_members
      WHERE course_code = $1 AND course_year = $2::int AND course_semester = $3::int AND user_id = $4::int
      RETURNING team_id`,
    [...keyParams(key), userId]
  )
  if (rows.length === 0) return
  await db.query(
    `DELETE FROM teams WHERE id = $1::int AND NOT EXISTS (SELECT 1 FROM team_members WHERE team_id = $1::int)`,
    [rows[0].team_id]
  )
}

/**
 * Sets the Team's repository. `replace: false` (a member's registration) never
 * overwrites one already there: the team_id key then rejects it. The caller has
 * run teams/repo-registration.ts.
 */
export async function setTeamRepository(
  db: Queryable,
  teamId: number,
  repo: { id: number; owner: string; name: string },
  registeredBy: number,
  { replace }: { replace: boolean }
): Promise<void> {
  if (replace) await clearTeamRepository(db, teamId)
  await db.query(
    `INSERT INTO team_repositories (team_id, repo_id, owner, name, registered_by)
     VALUES ($1::int, $2::bigint, $3, $4, $5::int)`,
    [teamId, repo.id, repo.owner, repo.name, registeredBy]
  )
}

/** Clears the Team's repository, so a member may register again. */
export async function clearTeamRepository(db: Queryable, teamId: number): Promise<void> {
  await db.query(`DELETE FROM team_repositories WHERE team_id = $1::int`, [teamId])
}

/** GitHub's number for the Team's registered repository; null when none. */
export async function getTeamRepositoryId(db: Queryable, teamId: number): Promise<number | null> {
  const { rows } = await db.query<{ repo_id: string | number }>(
    `SELECT repo_id FROM team_repositories WHERE team_id = $1::int`,
    [teamId]
  )
  return rows.length === 0 ? null : Number(rows[0].repo_id)
}
