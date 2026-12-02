"use client"

// Personal AI Key (#173) — an Admin / Instructor's own Anthropic key for
// "สร้างด้วย AI". The key is typed once and never comes back: the page only
// ever knows its last four characters. `locked` = an Admin is impersonating
// the owner: the status shows, nothing can change (#174). With a key the
// owner picks the AI Model it runs on (#176).
import { useState } from "react"
import { useToast } from "@/components/shell/ToastProvider"
import { ConfirmDialog } from "@/components/shell/ConfirmDialog"
import type { AiKeyStatus } from "@/lib/llm/ai-key"
import { AI_MODELS, aiModelLabel } from "@/lib/llm/models"

export function AiKeyForm({ initial, locked }: { initial: AiKeyStatus; locked: boolean }) {
  const { notify } = useToast()
  const [status, setStatus] = useState(initial)
  const [apiKey, setApiKey] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [confirmRemove, setConfirmRemove] = useState(false)

  async function handleSave() {
    setSaving(true)
    setError(null)
    try {
      const res = await fetch("/api/profile/ai-key", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ apiKey }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(data.errors?.apiKey ?? data.error ?? "บันทึกไม่สำเร็จ")
        return
      }
      setStatus(data.aiKey)
      setApiKey("")
      notify(
        "success",
        data.verified ? "บันทึก key ส่วนตัวเรียบร้อย" : "บันทึกแล้ว แต่ยังตรวจกับ Anthropic ไม่ได้ — จะรู้ผลเมื่อใช้งานครั้งแรก",
      )
    } catch {
      setError("เกิดข้อผิดพลาด กรุณาลองใหม่")
    } finally {
      setSaving(false)
    }
  }

  async function handleModel(model: string | null) {
    setSaving(true)
    try {
      const res = await fetch("/api/profile/ai-model", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        notify("error", data.errors?.model ?? data.error ?? "บันทึกไม่สำเร็จ")
        return
      }
      setStatus(data.aiKey)
      notify("success", model ? `ใช้ ${aiModelLabel(model)} แล้ว` : "ใช้ AI Model ค่าเริ่มต้นแล้ว")
    } catch {
      notify("error", "เกิดข้อผิดพลาด กรุณาลองใหม่")
    } finally {
      setSaving(false)
    }
  }

  async function handleRemove() {
    setSaving(true)
    try {
      const res = await fetch("/api/profile/ai-key", { method: "DELETE" })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        notify("error", data.error ?? "ลบไม่สำเร็จ")
        return
      }
      setStatus(data.aiKey)
      notify("success", "ลบ key ส่วนตัวแล้ว — จะใช้ key ของระบบแทน")
    } catch {
      notify("error", "เกิดข้อผิดพลาด กรุณาลองใหม่")
    } finally {
      setSaving(false)
      setConfirmRemove(false)
    }
  }

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
      <h2 className="mb-1 font-thai text-lg font-semibold text-slate-700">API key ส่วนตัว (Anthropic)</h2>
      <p className="mb-4 font-thai text-sm text-slate-500">
        ใช้กับปุ่ม &quot;สร้างด้วย AI&quot; ในหน้าแก้ไขโจทย์ — ถ้าไม่ตั้งไว้จะใช้ key ของระบบ
      </p>

      {!status.enabled ? (
        <p className="font-thai text-sm text-slate-400">ผู้ดูแลระบบยังไม่ได้เปิดใช้ key ส่วนตัว</p>
      ) : locked ? (
        <div className="space-y-2">
          <p className="rounded-lg bg-amber-50 px-3 py-2 font-thai text-sm text-amber-800">
            แก้ไม่ได้ระหว่างสวมสิทธิ์
          </p>
          <p className="font-thai text-sm text-slate-700">
            {status.hasKey ? (
              <>
                มี key ส่วนตัว <span className="font-mono">…{status.last4}</span> · AI Model{" "}
                {status.model ? aiModelLabel(status.model) : "ค่าเริ่มต้น"}
              </>
            ) : status.unreadable ? (
              "key ที่บันทึกไว้ใช้ไม่ได้แล้ว"
            ) : (
              "ไม่มี key ส่วนตัว"
            )}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {status.unreadable && (
            <p className="rounded-lg bg-amber-50 px-3 py-2 font-thai text-sm text-amber-800">
              key ที่บันทึกไว้ใช้ไม่ได้แล้ว กรุณาใส่ใหม่ — ระหว่างนี้ใช้ key ของระบบ
            </p>
          )}
          {status.hasKey && (
            <div className="flex items-center justify-between gap-3 rounded-lg bg-slate-50 px-3 py-2">
              <p className="font-thai text-sm text-slate-700">
                ใช้ key ส่วนตัว <span className="font-mono">…{status.last4}</span>
              </p>
              <button
                type="button"
                onClick={() => setConfirmRemove(true)}
                disabled={saving}
                className="font-thai text-sm text-red-600 hover:underline disabled:opacity-60"
              >
                ลบ
              </button>
            </div>
          )}
          {status.hasKey && (
            <div>
              <label htmlFor="ai-model" className="mb-1 block font-thai text-sm font-medium text-slate-700">
                AI Model
              </label>
              {status.modelGone && (
                <p className="mb-2 rounded-lg bg-amber-50 px-3 py-2 font-thai text-sm text-amber-800">
                  AI Model ที่เลือกไว้ไม่มีให้ใช้แล้ว — ตอนนี้ใช้ค่าเริ่มต้น กรุณาเลือกใหม่
                </p>
              )}
              <select
                id="ai-model"
                value={status.model ?? ""}
                onChange={(e) => handleModel(e.target.value || null)}
                disabled={saving}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-thai text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary disabled:opacity-60"
              >
                <option value="">ค่าเริ่มต้นของระบบ</option>
                {AI_MODELS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label} — {m.note}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div>
            <label className="mb-1 block font-thai text-sm font-medium text-slate-700">
              {status.hasKey ? "เปลี่ยนเป็น key ใหม่" : "API key"}
            </label>
            <input
              type="password"
              // Not a sign-in field: "off" is ignored for passwords, and a
              // browser would fill a saved login here (its email into the
              // nickname above). "new-password" stops that.
              autoComplete="new-password"
              data-1p-ignore
              data-lpignore="true"
              value={apiKey}
              onChange={(e) => {
                setApiKey(e.target.value)
                setError(null)
              }}
              placeholder="sk-ant-…"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
            />
            {error && <p className="mt-1 font-thai text-sm text-red-600">{error}</p>}
          </div>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving || !apiKey.trim()}
            className="rounded-lg bg-primary px-5 py-2 font-thai text-sm font-medium text-white hover:bg-primary-hover disabled:opacity-60"
          >
            {saving ? "กำลังตรวจ key…" : "บันทึก key"}
          </button>
        </div>
      )}

      {confirmRemove && (
        <ConfirmDialog
          title="ลบ key ส่วนตัว"
          message={`ลบ key …${status.last4}? หลังจากนี้ "สร้างด้วย AI" จะใช้ key ของระบบ`}
          onConfirm={handleRemove}
          onCancel={() => setConfirmRemove(false)}
          busy={saving}
        />
      )}
    </section>
  )
}
