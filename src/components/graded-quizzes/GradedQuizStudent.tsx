"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { FaArrowLeft, FaBan, FaClock, FaRedoAlt } from "react-icons/fa"
import { useToast } from "@/components/shell/ToastProvider"
import { ATTEMPT_EVENT_LABELS } from "@/lib/graded-quizzes/events"
import type { RecordAttempt, StudentRecord } from "@/lib/graded-quizzes/student-record"
import type { ScoreHistoryEntry } from "@/lib/graded-quizzes/grading-repository"
import type { ResultQuestion } from "@/lib/graded-quizzes/student-view"

import { fullName } from "@/lib/users/name"
import { SUBMIT_REASON_LABELS } from "@/lib/graded-quizzes/labels"
import { GradedQuizResult } from "./GradedQuizResult"
import { DateTimeField } from "@/components/windows/DateTimeField"
import { fromTimeDraft, timeDraftsValid, toTimeDraft } from "@/lib/time/input"
import { formatInstant, formatTimes } from "@/lib/time/format"

/** A score override, or `{ points: null }` to go back to the automatic score (#144). */
type OverrideBody = { points: number | null; reason?: string }

const STATE_LABEL = { "not-open": "ยังไม่ถึงเวลา", open: "เปิดอยู่", closed: "ปิดแล้ว" } as const

const input = "rounded-lg border border-gray-300 px-2.5 py-1.5 text-sm focus:border-secondary focus:outline-none"
const button =
  "inline-flex items-center gap-1.5 rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"

/**
 * Staff: one Student on one Graded Quiz (#143) — every attempt (voided ones
 * too) with its Variants, answers and scores, their Attempt Events and their
 * Make-up Sitting. Managers Extend or Void an attempt and give a Make-up.
 */
export function GradedQuizStudent({
  courseSlug,
  gradedQuizId,
  userId,
  canManage,
  makeUps,
  backPath,
}: {
  courseSlug: string
  gradedQuizId: number
  userId: number
  canManage: boolean
  /** Whether this kind has Make-up Sittings (`kindRules`; not an Exit Ticket, #196). */
  makeUps: boolean
  backPath: string
}) {
  const api = `/api/courses/${courseSlug}/graded-quizzes/${gradedQuizId}`
  const { notify } = useToast()
  const [record, setRecord] = useState<StudentRecord | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(
    (isCancelled: () => boolean = () => false) =>
      fetch(`${api}/students/${userId}`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((body: StudentRecord | null) => {
          if (!isCancelled() && body) setRecord(body)
        })
        .catch(() => {}),
    [api, userId]
  )
  useEffect(() => {
    let cancelled = false
    void load(() => cancelled)
    return () => {
      cancelled = true
    }
  }, [load])

  /** Send one staff action; on success the server answers the updated record. */
  async function act(url: string, method: string, body: unknown, success: string): Promise<boolean> {
    setBusy(true)
    const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    const payload = await res.json().catch(() => ({}))
    setBusy(false)
    if (!res.ok) {
      notify("error", Object.values((payload.errors ?? {}) as Record<string, string>)[0] ?? payload.error ?? "บันทึกไม่สำเร็จ")
      return false
    }
    // Extend / Void / Make-up answer with the record; a score override doesn't, so reload it.
    if (Array.isArray(payload.attempts)) setRecord(payload)
    else await load()
    notify("success", success)
    if (payload.warning) notify("warning", payload.warning) // a Make-up opened on another Verifier image, or with it down (#179)
    return true
  }

  if (!record) return <p className="text-sm text-slate-400">กำลังโหลด...</p>
  const counted = record.attempts.find((a) => a.counted) ?? null

  return (
    <div className="flex flex-col gap-4">
      <Link href={backPath} className="inline-flex w-fit items-center gap-1.5 text-sm text-secondary hover:underline">
        <FaArrowLeft className="h-3 w-3" /> กลับไปหน้า Quiz
      </Link>
      <div className="rounded-xl border border-gray-200 bg-white p-5">
        <p className="text-lg font-medium text-slate-800">
          {record.student.idCode && <span className="mr-2 font-mono text-slate-500">{record.student.idCode}</span>}
          {fullName(record.student)}
        </p>
        <p className="text-sm text-slate-500">{record.student.groupLabel}</p>
      </div>

      {makeUps && (
        <MakeupCard
          record={record}
          canManage={canManage}
          blocked={counted !== null}
          busy={busy}
          onSave={(body) => act(`${api}/makeups/${userId}`, "PUT", body, "บันทึกการสอบย้อนหลังแล้ว")}
        />
      )}

      <section className="flex flex-col gap-3">
        <h2 className="text-sm font-medium text-slate-600">การทำ Quiz</h2>
        {record.attempts.length === 0 && (
          <p className="rounded-xl border border-gray-200 bg-white p-5 text-sm text-slate-400">ยังไม่ได้เริ่มทำ</p>
        )}
        {[...record.attempts].reverse().map((a) => (
          <AttemptCard
            key={a.id}
            attempt={a}
            canManage={canManage}
            busy={busy}
            onExtend={(minutes) => act(`${api}/attempts/${a.id}/extend`, "POST", { minutes }, `ต่อเวลา ${minutes} นาทีแล้ว`)}
            onVoid={(reason) => act(`${api}/attempts/${a.id}/void`, "POST", { reason }, "ยกเลิก attempt แล้ว")}
            onOverride={(qid, body) =>
              act(
                `${api}/attempts/${a.id}/scores/${encodeURIComponent(qid)}`,
                "PUT",
                body,
                body.points === null ? "กลับไปใช้คะแนนอัตโนมัติแล้ว" : "แก้คะแนนแล้ว"
              )
            }
          />
        ))}
      </section>

      <section className="rounded-xl border border-gray-200 bg-white p-5">
        <h2 className="text-sm font-medium text-slate-600">เหตุการณ์ระหว่างสอบ</h2>
        {record.events.length === 0 ? (
          <p className="mt-2 text-sm text-slate-400">ไม่มี</p>
        ) : (
          <table className="mt-2 w-full text-sm">
            <tbody>
              {record.events.map((e, i) => (
                <tr key={i} className="border-b border-gray-100 last:border-0">
                  <td className="py-1.5 pr-3 text-slate-500 tabular-nums">{formatInstant(e.at)}</td>
                  <td className="px-3 py-1.5 text-slate-700">{ATTEMPT_EVENT_LABELS[e.kind]}</td>
                  <td className="px-3 py-1.5 text-xs text-slate-400">
                    {e.attemptId !== null && `attempt ${e.attemptId}`}
                    {typeof e.detail.questionId === "string" && ` · ข้อ ${e.detail.questionId}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  )
}

function AttemptCard({
  attempt: a,
  canManage,
  busy,
  onExtend,
  onVoid,
  onOverride,
}: {
  attempt: RecordAttempt
  canManage: boolean
  busy: boolean
  onExtend: (minutes: number) => Promise<boolean>
  onVoid: (reason: string) => Promise<boolean>
  onOverride: (questionId: string, body: OverrideBody) => Promise<boolean>
}) {
  const [minutes, setMinutes] = useState(10)
  const [voidReason, setVoidReason] = useState("")
  const [voiding, setVoiding] = useState(false)
  const canExtend = a.counted && (a.status === "in-progress" || a.submitReason === "timeout")
  const variants = Object.entries(a.variants)

  return (
    <div className={`rounded-xl border bg-white p-5 ${a.counted ? "border-gray-200" : "border-red-200 opacity-80"}`}>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium text-slate-700">attempt {a.id}</span>
        {a.counted ? (
          <span className="rounded-full bg-green-100 px-2 py-0.5 text-xs text-green-800">นับคะแนน</span>
        ) : (
          <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs text-red-700">ยกเลิกแล้ว</span>
        )}
        {a.source === "makeup" && <span className="rounded-full bg-blue-100 px-2 py-0.5 text-xs text-blue-800">สอบย้อนหลัง</span>}
        {a.extendedAt && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-800">ต่อเวลาแล้ว</span>}
        <span className="text-slate-500">
          {a.status === "in-progress" ? "กำลังทำ" : `ส่งแล้ว (${a.submitReason ? SUBMIT_REASON_LABELS[a.submitReason] : "-"})`}
        </span>
      </div>
      <dl className="mt-2 grid grid-cols-1 gap-x-6 gap-y-1 text-xs text-slate-500 sm:grid-cols-3">
        <div>เริ่ม {formatInstant(a.startedAt)}</div>
        <div>หมดเวลา {formatInstant(a.deadlineAt)}</div>
        {a.submittedAt && <div>ส่ง {formatInstant(a.submittedAt)}</div>}
        {variants.length > 0 && <div>ชุดข้อสอบ {variants.map(([q, v]) => `${q}: ${v}`).join(", ")}</div>}
      </dl>
      {a.voided && (
        <p className="mt-2 rounded-lg bg-red-50 p-2 text-sm text-red-700">
          ยกเลิกเมื่อ {formatInstant(a.voided.at)} — เหตุผล: {a.voided.reason}
        </p>
      )}

      {canManage && a.counted && (
        <div className="mt-3 flex flex-wrap items-end gap-3 border-t border-gray-100 pt-3">
          {canExtend && (
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={1}
                value={minutes}
                onChange={(e) => setMinutes(Number(e.target.value))}
                className={`${input} w-20`}
                aria-label="นาทีที่ต่อ"
              />
              <span className="text-sm text-slate-500">นาที</span>
              <button disabled={busy} onClick={() => void onExtend(minutes)} className={button}>
                <FaClock className="h-3 w-3" /> ต่อเวลา
              </button>
            </div>
          )}
          {voiding ? (
            <div className="flex flex-1 flex-wrap items-center gap-2">
              <input
                value={voidReason}
                onChange={(e) => setVoidReason(e.target.value)}
                placeholder="เหตุผลที่ยกเลิก (เช่น ป่วยระหว่างสอบ)"
                className={`${input} min-w-[220px] flex-1`}
              />
              <button
                disabled={busy || voidReason.trim() === ""}
                onClick={() => void onVoid(voidReason).then((ok) => ok && setVoiding(false))}
                className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 text-sm text-white transition hover:bg-red-700 disabled:opacity-50"
              >
                ยืนยันยกเลิก
              </button>
              <button onClick={() => setVoiding(false)} className={button}>
                ไม่ยกเลิก
              </button>
            </div>
          ) : (
            <button onClick={() => setVoiding(true)} className={`${button} text-red-700`}>
              <FaBan className="h-3 w-3" /> ยกเลิก attempt (Void)
            </button>
          )}
          {canExtend && a.status === "submitted" && (
            <p className="w-full text-xs text-slate-400">ต่อเวลา attempt ที่หมดเวลาแล้ว: นักศึกษากลับมาทำต่อได้ และคะแนนจะคิดใหม่เมื่อส่ง — ผลตรวจข้อตอบสั้นและคะแนนที่แก้ไว้ยังอยู่ถ้านักศึกษาไม่เปลี่ยนคำตอบข้อนั้น (เปลี่ยน → ล้าง และเก็บไว้ในประวัติคะแนน)</p>
          )}
        </div>
      )}

      {a.history.length > 0 && (
        <details className="mt-3">
          <summary className="cursor-pointer text-sm text-slate-500">ประวัติคะแนน ({a.history.length})</summary>
          <ul className="mt-2 flex flex-col gap-1 text-xs text-slate-500">
            {a.history.map((h, i) => (
              <HistoryLine key={i} entry={h} />
            ))}
          </ul>
        </details>
      )}

      {a.result && (
        <details className="mt-3">
          <summary className="cursor-pointer text-sm text-secondary">
            คำตอบและคะแนน — {a.result.earned} / {a.result.max}
            {a.result.pending > 0 && ` (รอตรวจ ${a.result.pending})`}
          </summary>
          <div className="mt-3">
            <GradedQuizResult
              result={a.result}
              tools={
                canManage && a.counted
                  ? (q) => (q.type === "short" ? null : <OverrideForm q={q} busy={busy} onSave={(body) => onOverride(q.id, body)} />)
                  : undefined
              }
            />
          </div>
        </details>
      )}
    </div>
  )
}

/** One entry of an attempt's score history: a regrade's replaced score (#144) or what an Extend cleared (#149). */
function HistoryLine({ entry: h }: { entry: ScoreHistoryEntry }) {
  const when = formatInstant(h.replacedAt)
  if (h.cause === "regrade") {
    return (
      <li>
        ข้อ {h.questionId} · regrade จาก Version {h.versionNo}: {h.points ?? "รอตรวจ"} / {h.max} — แทนที่เมื่อ {when}
      </li>
    )
  }
  const { review, override } = h
  return (
    <li>
      ข้อ {h.questionId} · นักศึกษาเปลี่ยนคำตอบหลังต่อเวลา — ล้างแล้วเมื่อ {when}
      {review && (
        <span className="block pl-4">
          ผลตรวจ {review.points} / {h.max}
          {review.by && ` โดย ${review.by}`}
          {review.reason && ` เหตุผล: ${review.reason}`}
          {review.comment && ` คอมเมนต์: ${review.comment}`}
        </span>
      )}
      {override && (
        <span className="block pl-4">
          คะแนนที่แก้ {override.points} / {h.max}
          {override.by && ` โดย ${override.by}`} เหตุผล: {override.reason}
        </span>
      )}
    </li>
  )
}

function MakeupCard({
  record,
  canManage,
  blocked,
  busy,
  onSave,
}: {
  record: StudentRecord
  canManage: boolean
  blocked: boolean
  busy: boolean
  onSave: (body: { opensAt: string | null; closesAt: string | null; reason: string }) => Promise<boolean>
}) {
  const m = record.makeup
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState({ opensAt: "", closesAt: "", reason: "" })

  function startEditing() {
    setDraft({ opensAt: toTimeDraft(m?.opensAt), closesAt: toTimeDraft(m?.closesAt), reason: m?.reason ?? "" })
    setEditing(true)
  }

  return (
    <section className="rounded-xl border border-gray-200 bg-white p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-medium text-slate-600">สอบย้อนหลัง (Make-up)</h2>
        {canManage && !editing && (
          <button disabled={blocked} onClick={startEditing} className={button}>
            <FaRedoAlt className="h-3 w-3" /> {m ? "แก้ไขเวลา" : "ให้สอบย้อนหลัง"}
          </button>
        )}
      </div>
      {m ? (
        <div className="mt-2 flex flex-col gap-1 text-sm text-slate-700">
          <p>
            {formatTimes([m.opensAt, m.closesAt])}{" "}
            <span className="text-xs text-slate-500">({STATE_LABEL[m.state]})</span>
          </p>
          <p>
            รหัสเข้าสอบ <span className="font-mono text-lg font-semibold tracking-widest text-primary">{m.accessCode}</span>
          </p>
          <p className="text-xs text-slate-500">เหตุผล: {m.reason}</p>
        </div>
      ) : (
        <p className="mt-2 text-sm text-slate-400">ไม่มี — ใช้เวลาเปิด–ปิดของ{record.student.groupLabel}</p>
      )}
      {canManage && blocked && (
        <p className="mt-2 text-xs text-slate-400">มี attempt ที่นับคะแนนอยู่ — ยกเลิก (Void) attempt นั้นก่อนจึงให้สอบย้อนหลังได้</p>
      )}
      {editing && (
        <div className="mt-3 flex flex-col gap-2 border-t border-gray-100 pt-3 sm:flex-row sm:flex-wrap sm:items-end">
          <div className="flex flex-col gap-1 text-xs text-slate-500">
            เปิด
            <DateTimeField label="เปิด" value={draft.opensAt} onChange={(v) => setDraft({ ...draft, opensAt: v })} inputClass={input} />
          </div>
          <div className="flex flex-col gap-1 text-xs text-slate-500">
            ปิด
            <DateTimeField label="ปิด" value={draft.closesAt} onChange={(v) => setDraft({ ...draft, closesAt: v })} inputClass={input} />
          </div>
          <label className="flex flex-1 flex-col gap-1 text-xs text-slate-500">
            เหตุผล
            <input
              value={draft.reason}
              onChange={(e) => setDraft({ ...draft, reason: e.target.value })}
              placeholder="เช่น ขาดสอบ (มีใบรับรองแพทย์)"
              className={`${input} min-w-[220px]`}
            />
          </label>
          <div className="flex gap-2">
            <button
              disabled={busy || !timeDraftsValid([draft.opensAt, draft.closesAt])}
              onClick={() =>
                void onSave({ opensAt: fromTimeDraft(draft.opensAt), closesAt: fromTimeDraft(draft.closesAt), reason: draft.reason }).then(
                  (ok) => ok && setEditing(false)
                )
              }
              className="rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-white transition hover:bg-primary-hover disabled:opacity-50"
            >
              บันทึก
            </button>
            <button onClick={() => setEditing(false)} className={button}>
              ยกเลิก
            </button>
          </div>
        </div>
      )}
    </section>
  )
}

/** A manager overrides one automatically scored answer (#144): points + a reason, or back to the automatic score. */
function OverrideForm({
  q,
  busy,
  onSave,
}: {
  q: ResultQuestion
  busy: boolean
  onSave: (body: OverrideBody) => Promise<boolean>
}) {
  const [open, setOpen] = useState(false)
  const [points, setPoints] = useState(String(q.earned ?? 0))
  const [reason, setReason] = useState("")
  const overridden = q.staffScore?.override != null

  if (!open) {
    return (
      <div className="mt-3 flex gap-2">
        <button onClick={() => setOpen(true)} className={button}>
          แก้คะแนน
        </button>
        {overridden && (
          <button disabled={busy} onClick={() => void onSave({ points: null })} className={button}>
            กลับไปใช้คะแนนอัตโนมัติ
          </button>
        )}
      </div>
    )
  }
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-gray-100 pt-3">
      <input
        type="number"
        min={0}
        max={q.points}
        step={0.25}
        value={points}
        onChange={(e) => setPoints(e.target.value)}
        className={`${input} w-20`}
        aria-label="คะแนน"
      />
      <span className="text-sm text-slate-500">/ {q.points}</span>
      <input
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder="เหตุผล (เช่น คำตอบถูกแต่เครื่องไม่รับ)"
        className={`${input} min-w-[220px] flex-1`}
      />
      <button
        disabled={busy || reason.trim() === "" || points === ""}
        onClick={() => void onSave({ points: Number(points), reason }).then((ok) => ok && setOpen(false))}
        className="rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-white transition hover:bg-primary-hover disabled:opacity-50"
      >
        บันทึก
      </button>
      <button onClick={() => setOpen(false)} className={button}>
        ยกเลิก
      </button>
    </div>
  )
}
