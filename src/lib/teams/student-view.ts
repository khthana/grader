// What a Student is shown of their Team (#211): its number and each member's
// Full Name and GitHub username — no Student ids, Groups or other Teams.
import { fullName } from "@/lib/users/name"
import type { Team } from "./repository"

export interface StudentTeam {
  teamNo: number
  members: { name: string; githubLogin: string | null; me: boolean }[]
}

export function studentTeamView(team: Team, userId: number): StudentTeam {
  return {
    teamNo: team.teamNo,
    members: team.members.map((m) => ({
      name: fullName({ title: m.title, name: m.name }),
      githubLogin: m.githubLogin,
      me: m.userId === userId,
    })),
  }
}
