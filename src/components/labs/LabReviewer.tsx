"use client"

import { useEffect, useRef, useState } from "react"
import { MilestoneDeductionPanel } from "./MilestoneDeductionPanel"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useToast } from "@/components/shell/ToastProvider"
import { useConfirmLeave, useUnsavedChangesGuard } from "@/components/shell/NavigationGuard"
import { canScore, MANUAL_STEPS, type ManualScores } from "@/lib/labs/manual"
import type { ReviewFile, ReviewHint, StudentReview } from "@/lib/labs/review"
import { LabResultView } from "./LabResultView"

const time = (iso: string) => new Date(iso).toLocaleString("th-TH", { dateStyle: "medium", timeStyle: "short" })

/**
 * One Student's Lab review (#162): their code with the hint lines marked, the
 * automatic result and hints, the tail comment, step logs, and the manual
 * points per rubric item + a comment. j / k = previous / next Student,
 * 1 / 2 / 3 = 0 / ครึ่ง / เต็ม on the item in focus (then the next one).
 */
export function LabReviewer({
  courseSlug,
  reviewPath,
  labId,
  initial,
}: {
  courseSlug: string
  /** `…/labs/{lid}/review` — a Student's page is `{reviewPath}/{userId}`. */
  reviewPath: string
  labId: number
  initial: StudentReview
}) {
  const router = useRouter()
  const { notify } = useToast()
  const [review, setReview] = useState(initial)
  const [scores, setScores] = useState<ManualScores>(initial.manual.scores)
  const [comment, setComment] = useState(initial.manual.comment)
  const [focus, setFocus] = useState(0)
  const [busy, setBusy] = useState(false)

  const api = `/api/courses/${courseSlug}/labs/${labId}`
  const sub = review.submission
  const checked = sub ? canScore(sub) : false
  const dirty =
    comment !== review.manual.comment ||
    review.items.some((i) => scores[i.id] !== review.manual.scores[i.id])
  useUnsavedChangesGuard(dirty)
  const confirmLeave = useConfirmLeave()

  function show(next: StudentReview) {
    setReview(next)
    setScores(next.manual.scores)
    setComment(next.manual.comment)
    setFocus(0)
  }
  async function open(sid: number) {
    const res = await fetch(`${api}/review/${review.student.userId}?sid=${sid}`)
    if (res.ok) show(await res.json())
  }
  async function reload() {
    const res = await fetch(`${api}/review/${review.student.userId}${sub ? `?sid=${sub.id}` : ""}`)
    if (res.ok) show(await res.json())
  }

  const setItem = (id: string, points: number) => setScores((s) => ({ ...s, [id]: points }))

  // Keys read the latest state through a ref, so the listener is added once.
  const keys = useRef({ review, focus, checked, confirmLeave })
  useEffect(() => {
    keys.current = { review, focus, checked, confirmLeave }
  })
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null
      if (e.ctrlKey || e.metaKey || e.altKey || target?.closest("input, textarea, select")) return
      const { review: r, focus: at, checked: ok, confirmLeave: leave } = keys.current
      const go = (userId: number) => leave(() => router.push(`${reviewPath}/${userId}`))
      if (e.key === "j" && r.nextUserId !== null) go(r.nextUserId)
      else if (e.key === "k" && r.prevUserId !== null) go(r.prevUserId)
      else if (ok && ["1", "2", "3"].includes(e.key) && r.items[at]) {
        const item = r.items[at]
        setItem(item.id, MANUAL_STEPS[Number(e.key) - 1].of(item.points))
        setFocus(Math.min(at + 1, r.items.length - 1))
      } else return
      e.preventDefault()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [router, reviewPath])

  async function save() {
    if (!sub) return
    setBusy(true)
    const res = await fetch(`${api}/submissions/${sub.id}/manual-scores`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scores, comment }),
    })
    const body = await res.json().catch(() => ({}))
    setBusy(false)
    if (!res.ok) return notify("error", body.error ?? "บันทึกไม่สำเร็จ")
    notify("success", "บันทึกคะแนนแล้ว")
    await reload()
  }
  async function reuse() {
    if (!sub) return
    setBusy(true)
    const res = await fetch(`${api}/submissions/${sub.id}/manual-scores/reuse`, { method: "POST" })
    const body = await res.json().catch(() => ({}))
    setBusy(false)
    if (!res.ok) return notify("error", body.error ?? "ใช้คะแนนเดิมไม่ได้")
    notify("success", "ใช้คะแนนเดิมแล้ว")
    await reload()
  }

  const nav = (userId: number | null, label: string, key: string) =>
    userId === null ? (
      <span className="text-slate-300">{label}</span>
    ) : (
      <Link href={`${reviewPath}/${userId}`} className="text-secondary hover:underline">
        {label} <kbd className="rounded border px-1 text-xs text-slate-400">{key}</kbd>
      </Link>
    )

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
        <div className="flex gap-4">
          {nav(review.prevUserId, "← คนก่อน", "k")}
          {nav(review.nextUserId, "คนถัดไป →", "j")}
        </div>
        {review.submissions.length > 0 && (
          <label className="flex items-center gap-2 text-slate-600">
            งานที่ส่ง
            <select
              value={sub?.id ?? ""}
              onChange={(e) => {
                const sid = Number(e.target.value)
                confirmLeave(() => void open(sid))
              }}
              className="rounded-lg border border-gray-300 px-2 py-1"
            >
              {review.submissions.map((s, i) => (
                <option key={s.id} value={s.id}>
                  #{review.submissions.length - i} · {time(s.submittedAt)}
                  {s.counted ? " (นับคะแนน)" : ""}
                  {s.isLate ? " · ส่งช้า" : ""}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {review.deduction && (
        <MilestoneDeductionPanel
          key={review.student.userId}
          api={api}
          userId={review.student.userId}
          deduction={review.deduction}
          total={review.milestoneTotal}
          onChanged={reload}
        />
      )}

      {!sub ? (
        <p className="rounded-xl border border-gray-200 bg-white p-6 text-center text-slate-400">ยังไม่ส่งงาน</p>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <div className="flex flex-col gap-4">
            {review.files.map((f) => (
              <CodeFile key={f.name} file={f} href={`${api}/submissions/${sub.id}/source/${encodeURIComponent(f.name)}`} />
            ))}
            {review.tailComment !== null && (
              <section className="rounded-xl border border-gray-200 bg-white p-4">
                <h3 className="mb-2 font-medium text-slate-800">คอมเมนต์ท้ายไฟล์</h3>
                {review.tailComment ? (
                  <pre className="whitespace-pre-wrap rounded bg-slate-50 p-3 text-sm text-slate-700">{review.tailComment}</pre>
                ) : (
                  <p className="text-sm text-slate-400">ไม่มี</p>
                )}
              </section>
            )}
            {sub.result && <LabResultView result={sub.result} />}
            {sub.staff?.error && (
              <p className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{sub.staff.error}</p>
            )}
          </div>

          <div className="flex flex-col gap-4">
            <section className="rounded-xl border border-gray-200 bg-white p-4 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-slate-500">
                  ส่ง {time(sub.submittedAt)}
                  {sub.isLate && <span className="ml-2 rounded bg-red-100 px-1.5 py-0.5 text-xs text-red-700">ส่งช้า</span>}
                </span>
                <span className="font-medium">อัตโนมัติ {sub.result?.autoTotal ?? "—"}</span>
              </div>
              <h3 className="mb-1 mt-3 font-medium text-slate-800">Hint ({review.hints.length})</h3>
              {review.hints.length === 0 ? (
                <p className="text-slate-400">ไม่มี</p>
              ) : (
                <ul className="list-inside list-disc text-amber-700">
                  {review.hints.map((h) => (
                    <li key={h.id}>
                      {h.rubric && <span className="mr-1 rounded bg-amber-100 px-1 text-xs font-medium">{h.rubric}</span>}
                      {h.label}
                      <HintLines hint={h} files={review.files.length} />
                    </li>
                  ))}
                </ul>
              )}
              {review.logs.length > 0 && (
                <details className="mt-3">
                  <summary className="cursor-pointer text-secondary">ดาวน์โหลด log ({review.logs.length})</summary>
                  <ul className="mt-2 flex flex-wrap gap-2">
                    {review.logs.map((l) => (
                      <li key={l.id}>
                        <a
                          href={`${api}/submissions/${sub.id}/logs/${encodeURIComponent(l.id)}`}
                          className="rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-600 hover:bg-slate-200"
                        >
                          {l.id}
                        </a>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </section>

            {review.items.length > 0 && (
              <section className="rounded-xl border border-gray-200 bg-white p-4 text-sm">
                <div className="mb-3 flex items-center justify-between">
                  <h3 className="font-medium text-slate-800">คะแนนผู้สอน</h3>
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs ${
                      review.reviewed ? "bg-green-100 text-green-700" : "bg-amber-100 text-amber-700"
                    }`}
                  >
                    {review.reviewed ? "ตรวจแล้ว" : "รอตรวจ"}
                  </span>
                </div>
                {!checked && <p className="mb-3 text-slate-400">ให้คะแนนได้เมื่อตรวจอัตโนมัติเสร็จ</p>}
                {review.earlier && (
                  <div className="mb-3 rounded-lg bg-slate-50 p-3 text-slate-600">
                    คะแนนงานก่อน ({time(review.earlier.submittedAt)}):{" "}
                    {review.items.map((i) => `${i.id} ${review.earlier!.scores[i.id] ?? "—"}/${i.points}`).join(", ")}
                    {review.earlier.canReuse ? (
                      <button
                        onClick={reuse}
                        disabled={busy || !checked}
                        className="ml-2 rounded bg-secondary px-2 py-0.5 text-xs text-white hover:bg-secondary-hover disabled:opacity-50"
                      >
                        ใช้คะแนนเดิม
                      </button>
                    ) : (
                      <span className="ml-2 text-xs text-slate-400">(hint หรือคอมเมนต์ท้ายไฟล์ต่างจากเดิม)</span>
                    )}
                  </div>
                )}
                <ul className="flex flex-col gap-2">
                  {review.items.map((item, i) => {
                    const auto = sub.result?.rubric.find((r) => r.id === item.id)?.auto ?? null
                    const linked = review.hints.filter((h) => h.rubric === item.id)
                    return (
                      <li
                        key={item.id}
                        onClick={() => setFocus(i)}
                        className={`rounded-lg border p-2 ${focus === i ? "border-secondary" : "border-gray-200"}`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span>
                            <span className="font-medium">{item.id}</span> {item.label}
                            {item.manualLabel && <span className="text-slate-400"> — {item.manualLabel}</span>}
                          </span>
                          <span className="text-slate-500">
                            {scores[item.id] ?? "—"}/{item.points}
                          </span>
                        </div>
                        {auto && (
                          <p className="mt-1 text-xs text-slate-500">
                            อัตโนมัติ {auto.earned}/{auto.points}
                          </p>
                        )}
                        {linked.length > 0 ? (
                          <ul className="mt-1 text-xs text-amber-700">
                            {linked.map((h) => (
                              <li key={h.id}>
                                ⚠ {h.label}
                                <HintLines hint={h} files={review.files.length} />
                              </li>
                            ))}
                          </ul>
                        ) : (
                          checked &&
                          review.hintedItems.includes(item.id) && <p className="mt-1 text-xs text-green-700">✓ ไม่มี hint</p>
                        )}
                        <div className="mt-1 flex gap-1">
                          {MANUAL_STEPS.map((s, k) => {
                            const value = s.of(item.points)
                            return (
                              <button
                                key={s.label}
                                disabled={!checked}
                                onClick={() => setItem(item.id, value)}
                                className={`rounded px-2 py-0.5 text-xs transition disabled:opacity-50 ${
                                  scores[item.id] === value ? "bg-primary text-white" : "bg-slate-100 hover:bg-slate-200"
                                }`}
                              >
                                {s.label} <span className="opacity-60">{k + 1}</span>
                              </button>
                            )
                          })}
                        </div>
                      </li>
                    )
                  })}
                </ul>
                {review.history.length > 0 && (
                  <div className="mt-3 rounded-lg bg-amber-50 p-3 text-xs text-amber-800">
                    <p className="mb-1 font-medium">คะแนนที่ล้างเมื่อเปลี่ยน Version</p>
                    <ul className="flex flex-col gap-1">
                      {review.history.map((h, k) => (
                        <li key={k}>
                          {h.rubricId} {h.points} คะแนน · {h.byName ?? "—"}
                          {h.bulk ? " (ให้เต็มทีละหลายคน)" : ""} · {time(h.givenAt)} — Version {h.versionNo}: {h.reason}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <label className="mt-3 flex flex-col gap-1 text-slate-600">
                  คอมเมนต์ถึงนักศึกษา
                  <textarea
                    value={comment}
                    onChange={(e) => setComment(e.target.value)}
                    maxLength={2000}
                    rows={3}
                    disabled={!checked}
                    className="rounded-lg border border-gray-300 px-3 py-2"
                  />
                </label>
                <button
                  onClick={save}
                  disabled={busy || !checked}
                  className="mt-3 w-full rounded-lg bg-primary px-4 py-2 text-white transition hover:bg-primary-hover disabled:opacity-50"
                >
                  {busy ? "กำลังบันทึก..." : "บันทึกคะแนน"}
                </button>
              </section>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

/** " · บรรทัด 12, 30" — where a `match` hint was found (file-qualified when the Lab takes several files). */
function HintLines({ hint, files }: { hint: ReviewHint; files: number }) {
  if (hint.lines.length === 0) return null
  const at = hint.lines.map((l) => (files > 1 ? `${l.file}:${l.line}` : String(l.line))).join(", ")
  return <span className="text-slate-400"> · บรรทัด {at}</span>
}

/** One file with line numbers; a line that raised a hint is marked with its labels. */
function CodeFile({ file, href }: { file: ReviewFile; href: string }) {
  const lines = file.text.split("\n")
  if (lines.at(-1) === "") lines.pop()
  return (
    <section className="overflow-hidden rounded-xl border border-gray-200 bg-white">
      <div className="flex items-center justify-between border-b border-gray-100 px-4 py-2 text-sm">
        <span className="font-medium text-slate-800">{file.name}</span>
        <a href={href} className="text-secondary hover:underline">
          ดาวน์โหลด
        </a>
      </div>
      <div className="max-h-[70vh] overflow-auto">
        <pre className="text-xs leading-5">
          {lines.map((line, i) => {
            const hints = file.hintLines[i + 1]
            return (
              <div key={i} className={`flex ${hints ? "bg-amber-50" : ""}`} title={hints?.join(", ")}>
                <span className="w-10 shrink-0 select-none pr-3 text-right text-slate-400">{i + 1}</span>
                <code className="whitespace-pre text-slate-800">{line}</code>
                {hints && <span className="ml-4 shrink-0 text-amber-700">← {hints.join(", ")}</span>}
              </div>
            )
          })}
        </pre>
      </div>
    </section>
  )
}
