"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { useToast } from "@/components/shell/ToastProvider"
import type { RepoCheck } from "@/lib/teams/repo-registration"
import { RepoChecks } from "./RepoChecks"

// A Team member registers the Team's GitHub repository (#212). Once it is
// saved only staff can change it, so the page reloads to show it read-only.
export function TeamRepositoryForm({ courseSlug }: { courseSlug: string }) {
  const router = useRouter()
  const { notify } = useToast()
  const [repository, setRepository] = useState("")
  const [busy, setBusy] = useState(false)
  const [checks, setChecks] = useState<RepoCheck[] | null>(null)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    try {
      const res = await fetch(`/api/courses/${courseSlug}/teams/mine/repository`, {
        method: "POST",
        body: JSON.stringify({ repository }),
      })
      const data = (await res.json().catch(() => ({}))) as { checks?: RepoCheck[]; error?: string }
      setChecks(data.checks ?? null)
      if (res.ok) {
        notify("success", "ลงทะเบียน repository แล้ว")
        router.refresh()
      } else if (data.error) {
        notify("error", data.error)
      }
    } catch {
      notify("error", "ลงทะเบียนไม่สำเร็จ")
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="mt-3 border-t border-gray-100 pt-3">
      <label className="text-sm font-medium text-slate-700" htmlFor="team-repository">
        repository ของทีม
      </label>
      <p className="text-xs text-slate-500">
        สร้าง repository ใน organization ของวิชา เพิ่มเพื่อนในทีมเป็น collaborator แล้วลงทะเบียนครั้งเดียว — หลังจากนั้นเปลี่ยนได้โดยผู้สอนเท่านั้น
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <input
          id="team-repository"
          value={repository}
          onChange={(e) => setRepository(e.target.value)}
          placeholder="owner/name"
          className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
        <button
          type="submit"
          disabled={busy || repository.trim() === ""}
          className="rounded-lg bg-primary px-4 py-1.5 text-sm font-medium text-white hover:bg-primary-hover disabled:opacity-50"
        >
          {busy ? "กำลังตรวจ..." : "ตรวจและลงทะเบียน"}
        </button>
      </div>
      {checks && <RepoChecks checks={checks} />}
    </form>
  )
}
