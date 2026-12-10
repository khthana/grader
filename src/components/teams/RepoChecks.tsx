import { FaCheckCircle, FaMinusCircle, FaTimesCircle } from "react-icons/fa"
import type { RepoCheck } from "@/lib/teams/repo-registration"

const TITLE: Record<RepoCheck["key"], string> = {
  org: "อยู่ใน organization ของวิชา",
  readable: "ระบบอ่าน repository ได้",
  access: "สมาชิกทุกคนเข้าถึงได้",
}

// The three Team repository checks (#212), each with its own result.
export function RepoChecks({ checks }: { checks: RepoCheck[] }) {
  return (
    <ol className="mt-2 flex flex-col gap-1.5 text-sm">
      {checks.map((c, i) => (
        <li key={c.key} className="flex items-start gap-2">
          {c.status === "pass" ? (
            <FaCheckCircle className="mt-0.5 h-4 w-4 shrink-0 text-green-600" />
          ) : c.status === "fail" ? (
            <FaTimesCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
          ) : (
            <FaMinusCircle className="mt-0.5 h-4 w-4 shrink-0 text-slate-300" />
          )}
          <span className={c.status === "fail" ? "text-red-700" : c.status === "skipped" ? "text-slate-400" : "text-slate-700"}>
            {i + 1}. {TITLE[c.key]} — {c.message}
          </span>
        </li>
      ))}
    </ol>
  )
}
