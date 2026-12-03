"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { FaCheckCircle, FaPlay } from "react-icons/fa"
import type { StudentSittingPayload } from "@/lib/graded-quizzes/student-view"
import { kindRules } from "@/lib/graded-quizzes/kind"
import { GradedQuizResult } from "./GradedQuizResult"
import { GradedQuizTaker } from "./GradedQuizTaker"

const formatTime = (iso: string) => new Date(iso).toLocaleString("th-TH", { dateStyle: "medium", timeStyle: "short" })

/**
 * A Student's page for one Graded Quiz (#136): the instructions with the
 * Access Code box before they start, the attempt while it runs, and only
 * "ส่งแล้ว" / "ไม่ได้ทำ" afterwards — with the result once released (#140). Everything comes from the server's
 * Student View — the countdown runs to the server's deadline.
 */
export function GradedQuizSitting({
  courseSlug,
  gradedQuizId,
  listPath,
}: {
  courseSlug: string
  gradedQuizId: number
  listPath: string
}) {
  const api = `/api/courses/${courseSlug}/graded-quizzes/${gradedQuizId}/attempt`
  const [data, setData] = useState<StudentSittingPayload | null>(null)
  /** Server clock − browser clock, measured when the payload arrived. */
  const [clockOffset, setClockOffset] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [code, setCode] = useState("")
  const [codeError, setCodeError] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)

  const accept = useCallback((body: StudentSittingPayload) => {
    setClockOffset(Date.parse(body.serverNow) - Date.now())
    setData(body)
  }, [])

  const reload = useCallback(async () => {
    const res = await fetch(api)
    const body = await res.json().catch(() => ({}))
    if (res.ok) accept(body)
    else setError(body.error ?? "เปิด Quiz ไม่สำเร็จ")
  }, [api, accept])

  useEffect(() => {
    let cancelled = false
    fetch(api).then(async (res) => {
      const body = await res.json().catch(() => ({}))
      if (cancelled) return
      if (res.ok) accept(body)
      else setError(body.error ?? "เปิด Quiz ไม่สำเร็จ")
    })
    return () => {
      cancelled = true
    }
  }, [api, accept])

  async function start() {
    setStarting(true)
    setCodeError(null)
    const res = await fetch(api, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
    })
    const body = await res.json().catch(() => ({}))
    setStarting(false)
    if (res.ok) return accept(body)
    setCodeError(body.error ?? "เริ่มทำไม่สำเร็จ")
    setCode("")
    void reload()
  }

  if (error) return <Notice>{error}</Notice>
  if (!data) return <p className="text-sm text-slate-400">กำลังโหลด...</p>

  const { quiz, window, status, attempt } = data
  const back = (
    <Link href={listPath} className="text-sm text-secondary hover:underline">
      ← กลับไปรายการ Quiz
    </Link>
  )

  if (status === "in-progress" && attempt) {
    return (
      <GradedQuizTaker
        api={api}
        attempt={attempt}
        antiCheat={kindRules(quiz.kind).antiCheat}
        clockOffset={clockOffset}
        onFinished={accept}
        onExpired={reload}
      />
    )
  }

  if (status === "submitted" && attempt) {
    return (
      <div className="flex flex-col gap-4">
        <div className="rounded-xl border border-green-200 bg-green-50 p-6 text-center">
          <FaCheckCircle className="mx-auto h-8 w-8 text-green-600" />
          <p className="mt-2 text-lg font-semibold text-green-800">ส่งแล้ว</p>
          {attempt.submittedAt && (
            <p className="mt-1 text-sm text-green-700">
              {attempt.submitReason === "timeout" ? "ส่งอัตโนมัติเมื่อหมดเวลา" : "ส่งเมื่อ"} {formatTime(attempt.submittedAt)}
            </p>
          )}
          {!data.result && <p className="mt-3 text-sm text-slate-600">คะแนนจะแสดงเมื่อผู้สอนประกาศผล</p>}
        </div>
        {data.result && <GradedQuizResult result={data.result} />}
        {back}
      </div>
    )
  }

  if (status === "missed") {
    return (
      <div className="flex flex-col gap-4">
        <Notice>ไม่ได้ทำ — หน้าต่างสอบของกลุ่มคุณปิดแล้ว</Notice>
        {back}
      </div>
    )
  }

  return (
    <div className="flex max-w-2xl flex-col gap-4">
      <div className="rounded-xl border border-gray-200 bg-white p-6">
        <h2 className="text-base font-semibold text-primary">คำชี้แจง</h2>
        {quiz.description && <p className="mt-2 whitespace-pre-line text-sm text-slate-600">{quiz.description}</p>}
        <ul className="mt-4 flex flex-col gap-1 text-sm text-slate-600">
          <li>
            {quiz.questionCount} ข้อ · {quiz.maxScore} คะแนน
          </li>
          <li>
            เวลาทำ <span className="font-semibold">{quiz.timeLimitMin} นาที</span> เริ่มนับเมื่อกด &quot;เริ่มทำ&quot;
          </li>
          {window.closesAt && <li>หน้าต่างสอบปิด {formatTime(window.closesAt)} — หมดเวลาไม่เกินเวลานี้</li>}
          <li>คำตอบบันทึกอัตโนมัติ และส่งอัตโนมัติเมื่อหมดเวลา</li>
          {kindRules(quiz.kind).antiCheat && (
            <li>ช่องตอบแบบเขียนวางข้อความไม่ได้ — ระบบบันทึกทุกครั้งที่พยายามวาง และทุกครั้งที่สลับแท็บหรือหน้าต่าง ให้ผู้สอนเห็น</li>
          )}
        </ul>
      </div>
      {data.code.locked ? (
        <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-700">
          กรอกรหัสเข้าสอบผิดครบกำหนดแล้ว — ติดต่อผู้สอนในห้องเพื่อปลดล็อก
        </div>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void start()
          }}
          className="flex flex-col gap-3 rounded-xl border border-gray-200 bg-white p-6"
        >
          <label className="text-sm font-medium text-slate-700" htmlFor="access-code">
            รหัสเข้าสอบ (ผู้สอนแสดงในห้อง)
          </label>
          <div className="flex flex-wrap items-center gap-3">
            <input
              id="access-code"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 4))}
              inputMode="numeric"
              autoComplete="off"
              placeholder="0000"
              className="w-32 rounded-lg border border-gray-300 px-3 py-2 text-center font-mono text-2xl tracking-[0.3em]"
            />
            <button
              type="submit"
              disabled={starting || code.length !== 4}
              className="inline-flex items-center gap-2 rounded-lg bg-primary px-5 py-2.5 text-sm font-medium text-white transition hover:bg-primary-hover disabled:opacity-50"
            >
              <FaPlay className="h-3 w-3" />
              เริ่มทำ
            </button>
          </div>
          {codeError && <p className="text-sm text-red-600">{codeError}</p>}
          {data.code.wrongCount > 0 && (
            <p className="text-sm text-amber-700">กรอกผิดได้อีก {data.code.triesLeft} ครั้ง</p>
          )}
        </form>
      )}
      {back}
    </div>
  )
}

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white py-12 text-center text-sm text-slate-500">{children}</div>
  )
}
