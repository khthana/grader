"use client"

import { useState } from "react"
import { FaGithub, FaPen } from "react-icons/fa"
import { useToast } from "@/components/shell/ToastProvider"
import type { RepoCheck } from "@/lib/teams/repo-registration"
import type { TeamRepository } from "@/lib/teams/repository"
import { RepoChecks } from "./RepoChecks"

// Staff see and change a Team's repository (#212): a new one runs the same three
// checks as a member's registration; an empty box clears it so the Team may
// register again.
export function TeamRepositoryCell({
  courseSlug,
  teamId,
  repository,
  onChanged,
}: {
  courseSlug: string
  teamId: number
  repository: TeamRepository | null
  onChanged: () => Promise<void>
}) {
  const { notify } = useToast()
  const current = repository ? `${repository.owner}/${repository.name}` : ""
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(current)
  const [busy, setBusy] = useState(false)
  const [checks, setChecks] = useState<RepoCheck[] | null>(null)

  async function save() {
    setBusy(true)
    try {
      const repo = value.trim() === "" ? null : value
      const res = await fetch(`/api/courses/${courseSlug}/teams/${teamId}/repository`, {
        method: "PUT",
        body: JSON.stringify({ repository: repo }),
      })
      const data = (await res.json().catch(() => ({}))) as { checks?: RepoCheck[]; error?: string }
      setChecks(data.checks ?? null)
      if (!res.ok) {
        if (data.error) notify("error", data.error)
        return
      }
      notify("success", repo === null ? "ล้าง repository แล้ว" : "บันทึก repository แล้ว")
      setEditing(false)
      setChecks(null)
      await onChanged()
    } catch {
      notify("error", "บันทึกไม่สำเร็จ")
    } finally {
      setBusy(false)
    }
  }

  if (!editing) {
    return (
      <div className="flex items-center gap-2">
        {repository ? (
          <a
            href={`https://github.com/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.name)}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 font-mono text-slate-700 hover:text-primary"
          >
            <FaGithub className="h-3.5 w-3.5" /> {current}
          </a>
        ) : (
          <span className="text-amber-600">ยังไม่ลงทะเบียน</span>
        )}
        <button
          onClick={() => {
            setValue(current)
            setEditing(true)
          }}
          className="flex h-6 w-6 items-center justify-center rounded text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          aria-label="เปลี่ยน repository"
          title="เปลี่ยน repository"
        >
          <FaPen className="h-3 w-3" />
        </button>
      </div>
    )
  }

  return (
    <div className="flex min-w-64 flex-col gap-1">
      <input
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder="owner/name — เว้นว่างเพื่อล้าง"
        aria-label="repository ของทีม"
        className="rounded-lg border border-slate-200 px-2 py-1 font-mono text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
      />
      <div className="flex gap-2">
        <button
          onClick={save}
          disabled={busy}
          className="rounded-lg bg-primary px-3 py-1 text-xs font-medium text-white hover:bg-primary-hover disabled:opacity-50"
        >
          {busy ? "กำลังตรวจ..." : "บันทึก"}
        </button>
        <button
          onClick={() => {
            setEditing(false)
            setChecks(null)
          }}
          disabled={busy}
          className="rounded-lg border border-slate-200 px-3 py-1 text-xs text-slate-600 hover:bg-slate-50"
        >
          ยกเลิก
        </button>
      </div>
      {checks && <RepoChecks checks={checks} />}
    </div>
  )
}
