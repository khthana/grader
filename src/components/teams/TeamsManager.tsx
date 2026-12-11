"use client"

import { useState } from "react"
import { FaGithub, FaUsers } from "react-icons/fa"
import { useToast } from "@/components/shell/ToastProvider"
import { fullName } from "@/lib/users/name"
import type { Team } from "@/lib/teams/repository"
import type { MilestoneSends } from "@/lib/labs/milestone-sends"
import { TeamRepositoryCell } from "./TeamRepositoryCell"

interface PasteResult {
  created: number[]
  problems: { lineNo: number; line: string; reason: string }[]
}

// The Teams page's body (#211): paste Student ids to create Teams, and a table
// of Teams whose members can be moved to another Team or taken out.
export function TeamsManager({
  courseSlug,
  initialTeams,
  milestones = [],
}: {
  courseSlug: string
  initialTeams: Team[]
  /** GitHub Milestones and the Teams that have sent each (#217) — the "ยังไม่ส่ง" filter. */
  milestones?: MilestoneSends[]
}) {
  const { notify } = useToast()
  const [teams, setTeams] = useState(initialTeams)
  /** The Milestone whose unsent Teams are shown; "" = every Team. */
  const [notSent, setNotSent] = useState("")
  const [text, setText] = useState("")
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<PasteResult | null>(null)
  const api = `/api/courses/${courseSlug}/teams`

  async function reload() {
    const res = await fetch(api)
    if (res.ok) setTeams(((await res.json()) as { teams: Team[] }).teams)
  }

  async function createFromPaste() {
    setBusy(true)
    try {
      const res = await fetch(api, { method: "POST", body: JSON.stringify({ text }) })
      if (!res.ok) {
        const { error } = (await res.json().catch(() => ({}))) as { error?: string }
        notify("error", error ?? "สร้างทีมไม่สำเร็จ")
        return
      }
      const data = (await res.json()) as PasteResult
      setResult(data)
      // Keep only the lines that failed, so they can be fixed and sent again.
      const failed = new Set(data.problems.map((p) => p.lineNo))
      setText(text.split(/\r?\n/).filter((_, i) => failed.has(i + 1)).join("\n"))
      await reload()
    } catch {
      notify("error", "สร้างทีมไม่สำเร็จ")
    } finally {
      setBusy(false)
    }
  }

  async function move(userId: number, teamId: number | null) {
    setBusy(true)
    try {
      const res = await fetch(`${api}/members/${userId}`, { method: "PUT", body: JSON.stringify({ teamId }) })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        notify("error", data.error ?? "ย้ายไม่สำเร็จ")
        return
      }
      notify("success", teamId === null ? "นำออกจากทีมแล้ว" : "ย้ายทีมแล้ว")
      await reload()
    } finally {
      setBusy(false)
    }
  }

  const memberCount = teams.reduce((n, t) => n + t.members.length, 0)
  const filter = milestones.find((m) => String(m.labId) === notSent)
  const shown = filter ? teams.filter((t) => !filter.sentTeamIds.includes(t.id)) : teams

  return (
    <div className="flex flex-col gap-6">
      <section className="rounded-xl border border-gray-200 bg-white p-5">
        <h2 className="font-medium text-slate-800">สร้างทีม</h2>
        <p className="mt-1 text-sm text-slate-500">
          วางรหัสนักศึกษา บรรทัดละ 1 ทีม คั่นรหัสด้วยช่องว่างหรือจุลภาค เช่น <code>66010001 66010002</code>
        </p>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={6}
          placeholder={"66010001 66010002\n66010003 66010004"}
          className="mt-3 w-full rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
        <div className="mt-3 flex items-center gap-3">
          <button
            onClick={createFromPaste}
            disabled={busy || text.trim() === ""}
            className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary-hover disabled:opacity-50"
          >
            {busy ? "กำลังสร้าง..." : "สร้างทีม"}
          </button>
          {result && (
            <span className="text-sm text-slate-600">
              สร้างแล้ว {result.created.length} ทีม
              {result.problems.length > 0 && ` · ไม่สำเร็จ ${result.problems.length} บรรทัด (เหลือไว้ในช่องให้แก้)`}
            </span>
          )}
        </div>
        {result && result.problems.length > 0 && (
          <ul className="mt-3 flex flex-col gap-1 rounded-lg bg-red-50 p-3 text-sm text-red-700">
            {result.problems.map((p) => (
              <li key={p.lineNo}>
                บรรทัด {p.lineNo} <code className="text-red-800">{p.line}</code> — {p.reason}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <div className="mb-2 flex flex-wrap items-center gap-3 text-sm text-slate-500">
          <span>
            {teams.length} ทีม · นักศึกษาในทีม {memberCount} คน
            {filter && ` · ยังไม่ส่ง ${filter.title} ${shown.length} ทีม`}
          </span>
          {milestones.length > 0 && (
            <select
              value={notSent}
              onChange={(e) => setNotSent(e.target.value)}
              aria-label="กรองทีมที่ยังไม่ส่ง"
              className="ml-auto rounded-lg border border-slate-200 bg-white px-2 py-1 text-sm text-slate-600"
            >
              <option value="">ทุกทีม</option>
              {milestones.map((m) => (
                <option key={m.labId} value={m.labId}>
                  ยังไม่ส่ง {m.title} (tag {m.tagName})
                </option>
              ))}
            </select>
          )}
        </div>
        {filter && shown.length === 0 && teams.length > 0 ? (
          <div className="rounded-xl border border-gray-200 bg-white py-16 text-center text-sm text-slate-400">
            ทุกทีมส่ง {filter.title} แล้ว
          </div>
        ) : teams.length === 0 ? (
          <div className="rounded-xl border border-gray-200 bg-white py-16 text-center text-sm text-slate-400">
            <FaUsers className="mx-auto mb-2 h-6 w-6" />
            ยังไม่มีทีม
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-4 py-3 text-left font-medium">ทีม</th>
                  <th className="px-4 py-3 text-left font-medium">กลุ่มเรียน</th>
                  <th className="px-4 py-3 text-left font-medium">รหัสนักศึกษา</th>
                  <th className="px-4 py-3 text-left font-medium">ชื่อ</th>
                  <th className="px-4 py-3 text-left font-medium">GitHub</th>
                  <th className="px-4 py-3 text-left font-medium">ย้าย / นำออก</th>
                  <th className="px-4 py-3 text-left font-medium">Repository</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((team) =>
                  team.members.map((m, i) => (
                    <tr key={m.userId} className={i === 0 ? "border-t border-gray-200" : ""}>
                      {i === 0 && (
                        <>
                          <td rowSpan={team.members.length} className="px-4 py-2 align-top font-medium text-slate-800">
                            ทีม {team.teamNo}
                          </td>
                          <td rowSpan={team.members.length} className="px-4 py-2 align-top text-slate-600">
                            {m.groupLabel}
                          </td>
                        </>
                      )}
                      <td className="px-4 py-2 font-mono text-slate-700">{m.sid ?? "—"}</td>
                      <td className="px-4 py-2 text-slate-800">{fullName({ title: m.title, name: m.name })}</td>
                      <td className="px-4 py-2">
                        {m.githubLogin ? (
                          <a
                            href={`https://github.com/${encodeURIComponent(m.githubLogin)}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-slate-700 hover:text-primary"
                          >
                            <FaGithub className="h-3.5 w-3.5" /> {m.githubLogin}
                          </a>
                        ) : (
                          <span className="text-amber-600">ยังไม่ผูก</span>
                        )}
                      </td>
                      <td className="px-4 py-2">
                        <select
                          value=""
                          disabled={busy}
                          onChange={(e) => move(m.userId, e.target.value === "out" ? null : Number(e.target.value))}
                          aria-label={`ย้ายหรือนำ ${m.sid ?? m.name} ออกจากทีม`}
                          className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-sm text-slate-600"
                        >
                          <option value="">เลือก…</option>
                          {teams
                            .filter((t) => t.id !== team.id)
                            .map((t) => (
                              <option key={t.id} value={t.id}>
                                ย้ายไปทีม {t.teamNo}
                              </option>
                            ))}
                          <option value="out">นำออกจากทีม</option>
                        </select>
                      </td>
                      {i === 0 && (
                        <td rowSpan={team.members.length} className="px-4 py-2 align-top">
                          <TeamRepositoryCell
                            courseSlug={courseSlug}
                            teamId={team.id}
                            repository={team.repository}
                            onChanged={reload}
                          />
                        </td>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}
