"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { FaFileArchive, FaEye } from "react-icons/fa"
import { useToast } from "@/components/shell/ToastProvider"
import type { LabPack, LabPackError } from "@/lib/labs/pack"
import { LabPackSummary } from "./LabPackSummary"
import { WeekSelect, type WeekOption } from "./WeekSelect"

type Preview = { pack: LabPack; overlayFiles: string[]; fixtureNames: string[]; notices: string[] }

/**
 * Upload a Lab Pack zip as a new Lab (#160): check it (preview, nothing saved),
 * then save — Version 1, whose Fixtures the lab-worker checks in the background.
 * With `labId`, the zip becomes that Lab's next Version (#165) — current once
 * its Fixtures pass, which regrades every Counted Lab Submission.
 */
export function LabUploadForm({
  courseSlug,
  coursePath,
  weeks = [],
  labId,
}: {
  courseSlug: string
  coursePath: string
  weeks?: WeekOption[]
  labId?: number
}) {
  const router = useRouter()
  const { notify } = useToast()
  const [file, setFile] = useState<File | null>(null)
  const [weekId, setWeekId] = useState<number | null>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [errors, setErrors] = useState<LabPackError[]>([])
  const [busy, setBusy] = useState(false)

  async function send(url: string) {
    const form = new FormData()
    form.set("file", file!)
    if (weekId !== null) form.set("weekId", String(weekId))
    setBusy(true)
    const res = await fetch(url, { method: "POST", body: form })
    setBusy(false)
    return { res, body: await res.json().catch(() => ({})) }
  }

  const failed = (body: { error?: string; errors?: LabPackError[] }, fallback: string) =>
    setErrors(body.errors ?? [{ path: "", message: body.error ?? fallback }])

  async function handlePreview() {
    const { res, body } = await send(`/api/courses/${courseSlug}/labs/preview`)
    if (res.ok) {
      setPreview(body as Preview)
      setErrors([])
    } else {
      setPreview(null)
      failed(body, "ตรวจไม่สำเร็จ")
    }
  }

  async function handleSave() {
    if (labId !== undefined) {
      const { res, body } = await send(`/api/courses/${courseSlug}/labs/${labId}/versions`)
      if (!res.ok) return failed(body, "บันทึกไม่สำเร็จ")
      notify("success", `บันทึก Version ${body.versionNo} แล้ว — กำลังตรวจ fixtures`)
      setFile(null)
      setPreview(null)
      router.refresh()
      return
    }
    const { res, body } = await send(`/api/courses/${courseSlug}/labs`)
    if (!res.ok) return failed(body, "บันทึกไม่สำเร็จ")
    notify("success", `สร้าง Lab "${body.lab.title}" แล้ว — กำลังตรวจ fixtures`)
    router.push(`${coursePath}/labs/${body.lab.id}`)
    router.refresh()
  }

  return (
    <div className="flex flex-col gap-4 font-thai">
      <div className="rounded-xl border border-gray-200 bg-white p-5">
        <p className="text-sm text-slate-600">
          อัปโหลด Lab Pack เป็นไฟล์ zip — <code className="rounded bg-slate-100 px-1">pack.json</code>,{" "}
          <code className="rounded bg-slate-100 px-1">overlay/</code> และ{" "}
          <code className="rounded bg-slate-100 px-1">fixtures/</code> พร้อม{" "}
          <code className="rounded bg-slate-100 px-1">expected.json</code>
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-4">
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-slate-600 transition hover:bg-slate-50">
            <FaFileArchive className="h-3.5 w-3.5" />
            {file ? file.name : "เลือกไฟล์ .zip"}
            <input
              type="file"
              accept=".zip,application/zip"
              className="hidden"
              onChange={(e) => {
                setFile(e.target.files?.[0] ?? null)
                e.target.value = ""
                setPreview(null)
                setErrors([])
              }}
            />
          </label>
          {labId === undefined && <WeekSelect weeks={weeks} value={weekId} onChange={setWeekId} />}
        </div>

        {errors.length > 0 && (
          <ul className="mt-3 flex flex-col gap-1 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            {errors.map((e, i) => (
              <li key={i}>
                {e.path && <code className="mr-2 rounded bg-red-100 px-1 font-mono text-xs">{e.path}</code>}
                {e.message}
              </li>
            ))}
          </ul>
        )}

        <div className="mt-4 flex justify-end gap-3">
          <button
            onClick={handlePreview}
            disabled={busy || !file}
            className="inline-flex items-center gap-2 rounded-lg border border-gray-300 px-4 py-2 text-sm text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
          >
            <FaEye className="h-3.5 w-3.5" />
            {busy ? "กำลังตรวจ…" : "ตรวจและดูตัวอย่าง"}
          </button>
          <button
            onClick={handleSave}
            disabled={busy || !preview}
            title={preview ? undefined : "กดตรวจและดูตัวอย่างก่อนบันทึก"}
            className="rounded-lg bg-primary px-4 py-2 text-sm text-white transition hover:bg-primary-hover disabled:opacity-50"
          >
            {labId === undefined ? "บันทึก Lab" : "บันทึก Version ใหม่"}
          </button>
        </div>
      </div>

      {preview && (
        <div className="rounded-xl border border-gray-200 bg-white p-5">
          <LabPackSummary {...preview} />
        </div>
      )}
    </div>
  )
}
