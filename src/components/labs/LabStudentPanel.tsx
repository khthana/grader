"use client"

import { useEffect, useState } from "react"
import { useToast } from "@/components/shell/ToastProvider"
import { formatInstant } from "@/lib/time/format"
import type {
  LabSubmissionView,
  StudentLabPage,
  StudentManualView,
  StudentSubmissionItem,
} from "@/lib/labs/student-view"
import type { LabSubmissionStatus } from "@/lib/labs/submissions"
import { LabResultView } from "./LabResultView"
import { LabWindowStateBadge } from "./LabWindowStateBadge"
import { tagBannerText, type TagBanner } from "@/lib/labs/tag-banner"
import { checkText, deductionText } from "@/lib/labs/deduction"

const POLL_MS = 3000

const STATUS_LABEL: Record<LabSubmissionStatus, string> = {
  queued: "รอตรวจ",
  running: "กำลังตรวจ",
  checked: "ตรวจแล้ว",
  error: "ตรวจไม่สำเร็จ",
  superseded: "ถูกแทนด้วยงานที่ส่งใหม่",
}

const inProgress = (s: { status: LabSubmissionStatus }) => s.status === "queued" || s.status === "running"

function statusText(s: { status: LabSubmissionStatus; queuePosition: number | null }) {
  return s.status === "queued" && s.queuePosition !== null ? `รอตรวจ — คิวที่ ${s.queuePosition}` : STATUS_LABEL[s.status]
}

/**
 * A Student's Lab (#161): upload one file per pack file — or, for a GitHub Lab
 * (#215), press ส่งงาน to send their Team's tagged commit — their submissions
 * (newest first — the newest counts) and the selected one's result. Polls
 * while a check is queued or running.
 */
export function LabStudentPanel({
  courseSlug,
  initial,
  tagBanner = null,
}: {
  courseSlug: string
  initial: StudentLabPage
  /** A GitHub Milestone's tag banner (#217), looked up once when the page loaded. */
  tagBanner?: TagBanner | null
}) {
  const { notify } = useToast()
  const [page, setPage] = useState(initial)
  const [banner, setBanner] = useState(tagBanner)
  const [selected, setSelected] = useState<number | null>(initial.submissions[0]?.id ?? null)
  const [detail, setDetail] = useState<LabSubmissionView | null>(null)
  const [files, setFiles] = useState<Record<string, File | null>>({})
  const [errors, setErrors] = useState<{ file: string; message: string }[]>([])
  const [busy, setBusy] = useState(false)
  const api = `/api/courses/${courseSlug}/labs/${page.id}`
  const pending = page.submissions.some(inProgress)
  const selectedItem = page.submissions.find((s) => s.id === selected) ?? null

  // Re-read the list while any check is waiting.
  useEffect(() => {
    if (!pending) return
    const timer = setInterval(async () => {
      const res = await fetch(`${api}/submissions`)
      if (res.ok) setPage(await res.json())
    }, POLL_MS)
    return () => clearInterval(timer)
  }, [api, pending])

  // The selected submission's detail — read again whenever its status moves.
  const selectedStatus = selectedItem?.status
  useEffect(() => {
    if (selected === null) return
    let cancelled = false
    fetch(`${api}/submissions/${selected}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => {
        if (!cancelled && body) setDetail(body.submission)
      })
    return () => {
      cancelled = true
    }
  }, [api, selected, selectedStatus])

  async function submit(e: React.SyntheticEvent) {
    e.preventDefault()
    const form = new FormData()
    for (const f of page.files) {
      const file = files[f.name]
      if (file) form.set(f.name, file)
    }
    setBusy(true)
    // A GitHub Lab sends the Team's tagged commit; the server reads it from GitHub.
    const res = page.github
      ? await fetch(`${api}/send`, { method: "POST" })
      : await fetch(`${api}/submit`, { method: "POST", body: form })
    setBusy(false)
    const body = await res.json().catch(() => ({}))
    if (!res.ok) {
      setErrors(body.errors ?? [])
      return notify("error", body.error ?? "ส่งงานไม่สำเร็จ")
    }
    setErrors([])
    setBanner(null) // the tag's commit is the counted one now
    setPage(body)
    setSelected(body.submissions[0]?.id ?? null)
    setDetail(null)
    notify("success", "ส่งงานแล้ว — รอตรวจ")
  }

  const takes = page.window.state === "open" || page.window.state === "late"

  return (
    <div className="flex flex-col gap-4">
      <section className="rounded-xl border border-gray-200 bg-white p-5">
        <div className="flex flex-wrap items-center gap-3 text-sm text-slate-600">
          <LabWindowStateBadge state={page.window.state} />
          {page.window.dueAt && <span>กำหนดส่ง {formatInstant(page.window.dueAt)}</span>}
          {page.window.closesAt && <span>ปิดรับ {formatInstant(page.window.closesAt)}</span>}
          <span>คะแนนเต็ม {page.maxPoints}</span>
        </div>
        {page.deduction && <DeductionNote deduction={page.deduction} />}
        {banner && takes && (
          <div role="status" className="mt-4 flex flex-wrap items-center gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
            <span className="font-medium">{tagBannerText(banner)}</span>
            <button
              type="button"
              onClick={submit}
              disabled={busy}
              className="ml-auto rounded-lg bg-primary px-3 py-1.5 text-sm text-white transition hover:bg-primary-hover disabled:opacity-50"
            >
              {busy ? "กำลังส่ง..." : "ส่งงานตอนนี้"}
            </button>
          </div>
        )}
        {page.github && <GitHubSendInfo github={page.github} />}
        {takes && page.github?.team?.repository && (
          <form onSubmit={submit} className="mt-4">
            <button
              type="submit"
              disabled={busy}
              className="rounded-lg bg-primary px-4 py-2 text-sm text-white transition hover:bg-primary-hover disabled:opacity-50"
            >
              {busy ? "กำลังส่ง..." : page.window.state === "late" ? "ส่งงาน (ส่งช้า)" : "ส่งงาน"}
            </button>
            <span className="ml-3 text-xs text-slate-500">ส่ง commit ที่ tag {page.github.tagName} ชี้อยู่ตอนกด</span>
          </form>
        )}
        {takes && !page.github && (
          <form onSubmit={submit} className="mt-4 flex flex-col gap-3">
            {page.files.map((f) => (
              <label key={f.name} className="flex flex-wrap items-center gap-3 text-sm">
                <span className="w-40 font-mono text-slate-700">{f.name}</span>
                <input
                  type="file"
                  onChange={(e) => setFiles((prev) => ({ ...prev, [f.name]: e.target.files?.[0] ?? null }))}
                  className="text-sm"
                />
                <span className="text-xs text-slate-400">ไม่เกิน {f.maxKb} KB · ชื่อไฟล์ใดก็ได้ ระบบเก็บเป็น {f.name}</span>
              </label>
            ))}
            {errors.length > 0 && (
              <ul className="rounded-md bg-red-50 p-3 text-sm text-red-700">
                {errors.map((err) => (
                  <li key={err.file}>
                    <span className="font-mono">{err.file}</span>: {err.message}
                  </li>
                ))}
              </ul>
            )}
            <div>
              <button
                type="submit"
                disabled={busy || page.files.some((f) => !files[f.name])}
                className="rounded-lg bg-primary px-4 py-2 text-sm text-white transition hover:bg-primary-hover disabled:opacity-50"
              >
                {busy ? "กำลังส่ง..." : page.window.state === "late" ? "ส่งงาน (ส่งช้า)" : "ส่งงาน"}
              </button>
            </div>
          </form>
        )}
      </section>

      {page.submissions.length > 0 && (
        <section className="rounded-xl border border-gray-200 bg-white p-5">
          <h2 className="mb-3 text-sm font-medium text-slate-600">งานที่ส่ง (งานล่าสุดคืองานที่นับคะแนน)</h2>
          <ul className="flex flex-col gap-1.5">
            {page.submissions.map((s: StudentSubmissionItem) => (
              <li key={s.id}>
                <button
                  onClick={() => setSelected(s.id)}
                  className={`flex w-full flex-wrap items-center gap-3 rounded-md border px-3 py-2 text-left text-sm transition ${
                    s.id === selected ? "border-secondary bg-blue-50" : "border-gray-200 hover:bg-slate-50"
                  }`}
                >
                  <span className="text-slate-700">{formatInstant(s.submittedAt)}</span>
                  {s.counted && <span className="rounded-full bg-primary px-2 py-0.5 text-xs text-white">นับคะแนน</span>}
                  {s.isLate && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-700">ส่งช้า</span>}
                  {s.commit && (
                    <span className="font-mono text-xs text-slate-500">
                      {s.commit.tag} · {s.commit.sha.slice(0, 7)}
                    </span>
                  )}
                  <span className="text-slate-500">{statusText(s)}</span>
                  {s.autoTotal !== null && <span className="ml-auto text-slate-700">คะแนนอัตโนมัติ {s.autoTotal}</span>}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {selectedItem && (
        <section className="rounded-xl border border-gray-200 bg-white p-5">
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <h2 className="text-sm font-medium text-slate-600">ผลตรวจ · {formatInstant(selectedItem.submittedAt)}</h2>
            {detail?.id === selectedItem.id &&
              detail.files.map((name) => (
                <a
                  key={name}
                  href={`${api}/submissions/${selectedItem.id}/source/${encodeURIComponent(name)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-mono text-xs text-secondary hover:underline"
                >
                  {name}
                </a>
              ))}
          </div>
          {detail?.id === selectedItem.id && detail.result ? (
            <>
              <LabResultView result={detail.result} />
              {detail.manual && <ManualReviewView manual={detail.manual} />}
            </>
          ) : (
            <p className="text-sm text-slate-500">{statusText(selectedItem)}</p>
          )}
        </section>
      )}
    </div>
  )
}

/** A GitHub Lab's tag and required files, and the Team's repository — or why the Student can't send yet (#215). */
function GitHubSendInfo({ github }: { github: NonNullable<StudentLabPage["github"]> }) {
  const repo = github.team?.repository
  return (
    <div className="mt-4 space-y-2 text-sm text-slate-600">
      {github.team === null ? (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-amber-800">ยังไม่มีทีม — ติดต่อผู้สอน</p>
      ) : repo ? (
        <p>
          ทีม {github.team.teamNo} · repository{" "}
          <a
            href={`https://github.com/${repo.owner}/${repo.name}`}
            target="_blank"
            rel="noopener noreferrer"
            className="font-mono text-secondary hover:underline"
          >
            {repo.owner}/{repo.name}
          </a>
        </p>
      ) : (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-amber-800">ทีม {github.team.teamNo} ยังไม่ได้ลงทะเบียน repository</p>
      )}
      <p>
        ก่อนกดส่งงาน: <span className="font-mono">git tag {github.tagName}</span> แล้ว{" "}
        <span className="font-mono">git push origin {github.tagName}</span> · ไฟล์ที่ต้องมี:{" "}
        <span className="font-mono">{github.requiredFiles.join(", ")}</span>
      </p>
    </div>
  )
}

/** The instructor's review of a checked submission (#163): waiting until the Lab's results are released. */
function ManualReviewView({ manual }: { manual: StudentManualView }) {
  if (!manual.released) {
    return <p className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">ส่วนที่ผู้สอนตรวจ: รอผู้สอนตรวจ</p>
  }
  return (
    <div className="mt-4 space-y-2 rounded-lg border border-gray-200 p-3">
      <h3 className="text-sm font-medium text-slate-700">ผลตรวจจากผู้สอน</h3>
      {manual.items.length > 0 && (
        <ul className="space-y-1 text-sm text-slate-600">
          {manual.items.map((i) => (
            <li key={i.id}>
              <span className="font-mono">{i.id}</span> {i.label}: {i.earned ?? "—"}/{i.points}
            </li>
          ))}
        </ul>
      )}
      {manual.comment && <p className="whitespace-pre-wrap text-sm text-slate-700">{manual.comment}</p>}
      <p className="text-sm font-medium text-slate-800">รวม {manual.total} คะแนน</p>
    </div>
  )
}

/** Their Milestone Deduction once the results are released (#220): the Check score, the deduction and staff's reason. */
function DeductionNote({ deduction: d }: { deduction: NonNullable<StudentLabPage["deduction"]> }) {
  if (d.status === "none") return null
  const check = checkText(d)
  return (
    <p className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">
      {check && <span className="mr-3">{check}</span>}
      <span className="font-medium">คะแนนรายบุคคล: {deductionText(d)}</span>
      {d.total !== null && <span className="ml-3">คะแนน Milestone ของคุณ {d.total}</span>}
    </p>
  )
}
