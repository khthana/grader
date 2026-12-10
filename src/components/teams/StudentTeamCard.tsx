import { FaGithub, FaUsers } from "react-icons/fa"
import type { StudentTeam } from "@/lib/teams/student-view"
import { TeamRepositoryForm } from "./TeamRepositoryForm"

// A Student's Team on their Lab page (#211) — or, once the Course has Teams,
// that they have none, which means they cannot send a Project Milestone.
export function StudentTeamCard({
  team,
  courseHasTeams,
  courseSlug,
}: {
  team: StudentTeam | null
  courseHasTeams: boolean
  courseSlug: string
}) {
  if (!team && !courseHasTeams) return null
  if (!team) {
    return (
      <div className="mb-6 flex items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 px-5 py-4 text-sm text-amber-800">
        <FaUsers className="h-4 w-4 shrink-0" />
        คุณยังไม่มีทีม — งานโปรเจกต์ส่งเป็นทีม แจ้งผู้สอนเพื่อจัดทีม
      </div>
    )
  }
  return (
    <div className="mb-6 rounded-xl border border-gray-200 bg-white px-5 py-4">
      <p className="flex items-center gap-2 font-medium text-slate-800">
        <FaUsers className="h-4 w-4 text-primary" /> ทีม {team.teamNo}
      </p>
      <ul className="mt-2 flex flex-col gap-1 text-sm">
        {team.members.map((m, i) => (
          <li key={i} className="flex flex-wrap items-center gap-2 text-slate-700">
            <span>
              {m.name}
              {m.me && <span className="text-slate-400"> (คุณ)</span>}
            </span>
            {m.githubLogin ? (
              <span className="inline-flex items-center gap-1 text-slate-500">
                <FaGithub className="h-3.5 w-3.5" /> {m.githubLogin}
              </span>
            ) : (
              <span className="text-amber-600">ยังไม่ผูกบัญชี GitHub</span>
            )}
          </li>
        ))}
      </ul>
      {team.repository ? (
        <p className="mt-3 flex items-center gap-2 border-t border-gray-100 pt-3 text-sm text-slate-700">
          <FaGithub className="h-4 w-4" />
          <a href={`https://github.com/${team.repository.split("/").map(encodeURIComponent).join("/")}`} target="_blank" rel="noreferrer" className="font-mono hover:text-primary">
            {team.repository}
          </a>
        </p>
      ) : (
        <TeamRepositoryForm courseSlug={courseSlug} />
      )}
    </div>
  )
}
