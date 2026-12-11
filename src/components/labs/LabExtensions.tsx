"use client"

import { useEffect, useState } from "react"
import { ConfirmDialog } from "@/components/shell/ConfirmDialog"
import { useToast } from "@/components/shell/ToastProvider"
import { DateTimeField } from "@/components/windows/DateTimeField"
import { fromTimeDraft, timeDraftsValid, toTimeDraft } from "@/lib/time/input"
import { formatInstant } from "@/lib/time/format"
import type { ExtensionRow, LabRosterStudent, LabTeamOption, TeamExtensionRow } from "@/lib/labs/extensions"
import { fullName } from "@/lib/users/name"
import { LabWindowStateBadge } from "./LabWindowStateBadge"

type Draft = { id: string; opensAt: string; dueAt: string; closesAt: string; reason: string }
const EMPTY: Draft = { id: "", opensAt: "", dueAt: "", closesAt: "", reason: "" }

/** One row of either list: a Student's Extension or a Team's (#218). */
type Row = Omit<ExtensionRow, keyof LabRosterStudent | "byTeam"> & { id: number; who: string; groupLabel: string; byTeam?: boolean }
type Option = { id: number; text: string }
type StudentBody = { extensions: ExtensionRow[]; students: LabRosterStudent[] }
type TeamBody = { extensions: TeamExtensionRow[]; teams: LabTeamOption[] }

const teamName = (t: LabTeamOption) => `ทีม ${t.teamNo} · ${t.members}`

const input = "rounded-md border border-gray-300 px-2 py-1 text-sm"
const label = (s: { idCode: string | null; title: string | null; name: string }) =>
  `${s.idCode ? `${s.idCode} ` : ""}${fullName({ title: s.title, name: s.name })}`

/**
 * Lab Extensions (#164): a window for one Student, with a reason, replacing
 * their Group's — set, edit, remove. `team` (#218, a Project Milestone): the
 * same for a whole Team, every member judged by it. Opening one needs the
 * current Version's Fixtures to have passed (the route answers 409 otherwise).
 */
export function LabExtensions({ courseSlug, labId, team = false }: { courseSlug: string; labId: number; team?: boolean }) {
  const { notify } = useToast()
  const api = `/api/courses/${courseSlug}/labs/${labId}/${team ? "team-extensions" : "extensions"}`
  const [rows, setRows] = useState<Row[] | null>(null)
  const [options, setOptions] = useState<Option[]>([])
  const [draft, setDraft] = useState<Draft | null>(null)
  const [removing, setRemoving] = useState<Row | null>(null)
  const [busy, setBusy] = useState(false)

  const apply = (body: StudentBody | TeamBody) => {
    if ("teams" in body) {
      setRows(body.extensions.map((r) => ({ ...r, id: r.teamId, who: teamName(r) })))
      setOptions(body.teams.map((t) => ({ id: t.teamId, text: `${teamName(t)} · ${t.groupLabel}` })))
    } else {
      setRows(body.extensions.map((r) => ({ ...r, id: r.userId, who: label(r) })))
      setOptions(body.students.map((s) => ({ id: s.userId, text: `${label(s)} · ${s.groupLabel}` })))
    }
  }

  useEffect(() => {
    let cancelled = false
    fetch(api)
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => {
        if (!cancelled && body) apply(body)
      })
    return () => {
      cancelled = true
    }
  }, [api])

  async function send(id: string, init: RequestInit, success: string) {
    setBusy(true)
    const res = await fetch(`${api}/${id}`, init)
    const body = await res.json().catch(() => null)
    setBusy(false)
    if (!res.ok) {
      notify("error", body?.error ?? "บันทึกไม่สำเร็จ")
      return false
    }
    apply(body)
    notify("success", success)
    return true
  }

  async function save() {
    if (!draft?.id) return notify("error", team ? "เลือกทีม" : "เลือกนักศึกษา")
    const ok = await send(
      draft.id,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          opensAt: fromTimeDraft(draft.opensAt),
          dueAt: fromTimeDraft(draft.dueAt),
          closesAt: fromTimeDraft(draft.closesAt),
          reason: draft.reason,
        }),
      },
      "บันทึกการขยายเวลาแล้ว"
    )
    if (ok) setDraft(null)
  }

  async function remove(row: Row) {
    if (await send(String(row.id), { method: "DELETE" }, "ยกเลิกการขยายเวลาแล้ว")) setRemoving(null)
  }

  if (!rows) return null
  const set = (field: keyof Draft) => (e: { target: { value: string } }) =>
    setDraft((d) => (d ? { ...d, [field]: e.target.value } : d))

  return (
    <section className="rounded-xl border border-gray-200 bg-white p-5">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div>
          <h2 className="font-medium text-slate-800">{team ? "ขยายเวลาส่งทั้งทีม" : "ขยายเวลาส่งรายคน"}</h2>
          <p className="text-xs text-slate-400">
            {team
              ? "ช่วงเวลาของทีมแทนช่วงของกลุ่มและการขยายเวลารายคน — สมาชิกทุกคนเห็น Lab, ส่งได้ และส่งช้า ตามช่วงนี้"
              : "ช่วงเวลาของนักศึกษาคนนั้นแทนช่วงของกลุ่ม — เห็น Lab, ส่งได้ และส่งช้า ตามช่วงนี้"}
          </p>
        </div>
        {!draft && (
          <button
            onClick={() => setDraft(EMPTY)}
            className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-slate-700 transition hover:bg-slate-50"
          >
            + ขยายเวลา
          </button>
        )}
      </div>

      {rows.length === 0 ? (
        <p className="text-sm text-slate-500">ยังไม่มีการขยายเวลา</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-slate-500">
              <tr>
                <th className="py-1 pr-3">{team ? "ทีม" : "นักศึกษา"}</th>
                <th className="py-1 pr-3">กลุ่ม</th>
                <th className="py-1 pr-3">เปิด</th>
                <th className="py-1 pr-3">กำหนดส่ง</th>
                <th className="py-1 pr-3">ปิด</th>
                <th className="py-1 pr-3">เหตุผล</th>
                <th className="py-1 pr-3">สถานะ</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-gray-100 align-top">
                  <td className="py-1.5 pr-3">{r.who}</td>
                  <td className="py-1.5 pr-3">{r.groupLabel}</td>
                  <td className="py-1.5 pr-3">{formatInstant(r.opensAt)}</td>
                  <td className="py-1.5 pr-3">{r.dueAt ? formatInstant(r.dueAt) : "—"}</td>
                  <td className="py-1.5 pr-3">{formatInstant(r.closesAt)}</td>
                  <td className="py-1.5 pr-3 whitespace-pre-wrap">{r.reason}</td>
                  <td className="py-1.5 pr-3">
                    <LabWindowStateBadge state={r.state} />
                    {r.byTeam && <p className="mt-1 text-xs text-amber-700">ใช้ช่วงของทีมแทน</p>}
                  </td>
                  <td className="space-x-2 py-1.5 whitespace-nowrap">
                    <button
                      disabled={busy}
                      onClick={() =>
                        setDraft({
                          id: String(r.id),
                          opensAt: toTimeDraft(r.opensAt),
                          dueAt: toTimeDraft(r.dueAt),
                          closesAt: toTimeDraft(r.closesAt),
                          reason: r.reason,
                        })
                      }
                      className="text-xs text-secondary hover:underline"
                    >
                      แก้ไข
                    </button>
                    <button disabled={busy} onClick={() => setRemoving(r)} className="text-xs text-red-600 hover:underline">
                      ยกเลิก
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {draft && (
        <div className="mt-4 space-y-3 rounded-lg border border-gray-200 bg-slate-50 p-3">
          <label className="block text-sm">
            <span className="mb-1 block text-xs text-slate-500">{team ? "ทีม" : "นักศึกษา"}</span>
            <select value={draft.id} onChange={set("id")} className={`${input} w-full bg-white`}>
              <option value="">— เลือก —</option>
              {options.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.text}
                </option>
              ))}
            </select>
          </label>
          <div className="grid gap-3 sm:grid-cols-3">
            {(
              [
                ["opensAt", "เปิด"],
                ["dueAt", "กำหนดส่ง (ไม่ใส่ = ไม่มีส่งช้า)"],
                ["closesAt", "ปิด"],
              ] as const
            ).map(([field, text]) => (
              <div key={field} className="block text-sm">
                <span className="mb-1 block text-xs text-slate-500">{text}</span>
                <DateTimeField label={text} value={draft[field]} onChange={(v) => setDraft((d) => (d ? { ...d, [field]: v } : d))} inputClass={`${input} bg-white`} />
              </div>
            ))}
          </div>
          <label className="block text-sm">
            <span className="mb-1 block text-xs text-slate-500">เหตุผล</span>
            <textarea
              value={draft.reason}
              onChange={set("reason")}
              rows={2}
              maxLength={500}
              placeholder="เช่น ลาป่วยวันพุธ / ย้ายไปทำกับกลุ่มวันพฤหัส"
              className={`${input} w-full bg-white`}
            />
          </label>
          <div className="flex gap-2">
            <button
              disabled={busy || !timeDraftsValid([draft.opensAt, draft.dueAt, draft.closesAt])}
              onClick={() => void save()}
              className="rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-white transition hover:bg-primary-hover disabled:opacity-50"
            >
              บันทึก
            </button>
            <button
              disabled={busy}
              onClick={() => setDraft(null)}
              className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-slate-700 transition hover:bg-white"
            >
              ยกเลิก
            </button>
          </div>
        </div>
      )}

      {removing && (
        <ConfirmDialog
          title="ยกเลิกการขยายเวลา"
          message={`${removing.who} จะกลับไปใช้ช่วงเวลาของ${removing.groupLabel}${team ? " (หรือการขยายเวลารายคน)" : ""}`}
          confirmLabel="ยกเลิกการขยายเวลา"
          onConfirm={() => void remove(removing)}
          onCancel={() => setRemoving(null)}
          busy={busy}
        />
      )}
    </section>
  )
}
