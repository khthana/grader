"use client"

import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { useCallback, useEffect, useState } from "react"
import { FaCheckCircle, FaPlay, FaTicketAlt } from "react-icons/fa"
import { homeCards } from "@/lib/graded-quizzes/home-card"
import { kindRules } from "@/lib/graded-quizzes/kind"
import { UngradedBadge } from "./UngradedBadge"
import type { StudentGradedQuizItem } from "@/lib/graded-quizzes/student-view"

/** How often the cards are read again — one goes once its window closes. */
const REFRESH_MS = 30_000

const formatClock = (iso: string) =>
  new Date(iso).toLocaleTimeString("th-TH", { timeZone: "Asia/Bangkok", hour: "2-digit", minute: "2-digit" })

/**
 * A Student's course home (#197): one "Exit Ticket เปิดอยู่" card per Exit Ticket
 * whose window is open for them, with the Access Code box — a shortcut to the
 * sitting page, not a menu item. Mounted by the course layout for Students; shows
 * on `homePath` only. Starting goes through the attempt route like the sitting page.
 */
export function ExitTicketHomeCards({
  courseSlug,
  coursePath,
  homePath,
}: {
  courseSlug: string
  coursePath: string
  homePath: string
}) {
  const pathname = usePathname()
  const onHome = pathname === homePath
  const [cards, setCards] = useState<StudentGradedQuizItem[]>([])

  const load = useCallback(async () => {
    const res = await fetch(`/api/courses/${courseSlug}/graded-quizzes`, { cache: "no-store" })
    if (res.ok) setCards(homeCards((await res.json()).gradedQuizzes ?? []))
  }, [courseSlug])

  useEffect(() => {
    if (!onHome) return
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the state is set once the response arrives
    void load()
    const t = setInterval(() => void load(), REFRESH_MS)
    return () => clearInterval(t)
  }, [onHome, load])

  if (!onHome || cards.length === 0) return null
  return (
    <div className="mb-4 flex flex-col gap-3 font-thai">
      {cards.map((q) => (
        <ExitTicketCard key={q.id} item={q} courseSlug={courseSlug} coursePath={coursePath} onChanged={load} />
      ))}
    </div>
  )
}

function ExitTicketCard({
  item: q,
  courseSlug,
  coursePath,
  onChanged,
}: {
  item: StudentGradedQuizItem
  courseSlug: string
  coursePath: string
  onChanged: () => Promise<void>
}) {
  const router = useRouter()
  const [code, setCode] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)
  /** Locked out after the fifth wrong code — the box goes, as on the sitting page. */
  const [locked, setLocked] = useState(false)
  const sittingPath = `${coursePath}/graded-quizzes/${q.id}`

  async function start() {
    setStarting(true)
    setError(null)
    const res = await fetch(`/api/courses/${courseSlug}/graded-quizzes/${q.id}/attempt`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
    })
    const body = await res.json().catch(() => ({}))
    setStarting(false)
    if (res.ok) return router.push(sittingPath)
    setCode("")
    if (body.reason === "locked") setLocked(true)
    setError(
      body.reason === "wrong-code" && typeof body.triesLeft === "number"
        ? `${body.error ?? "รหัสไม่ถูกต้อง"} — กรอกผิดได้อีก ${body.triesLeft} ครั้ง`
        : (body.error ?? "เริ่มทำไม่สำเร็จ")
    )
    void onChanged()
  }

  return (
    <div className="rounded-xl border border-amber-300 bg-amber-50 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <FaTicketAlt className="h-4 w-4 text-amber-700" />
        <span className="text-sm font-semibold text-amber-900">{kindRules(q.kind).label} เปิดอยู่</span>
        <span className="text-sm text-slate-700">{q.title}</span>
        <UngradedBadge kind={q.kind} />
        {q.closesAt && <span className="ml-auto text-xs text-slate-500">ปิด {formatClock(q.closesAt)} น.</span>}
      </div>
      {q.status === "open" && locked && <p className="mt-3 text-sm text-red-700">{error}</p>}
      {q.status === "open" && !locked && (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void start()
          }}
          className="mt-3 flex flex-wrap items-center gap-3"
        >
          <input
            aria-label={`รหัสเข้า ${q.title}`}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 4))}
            inputMode="numeric"
            autoComplete="off"
            placeholder="0000"
            className="w-28 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-center font-mono text-xl tracking-[0.3em]"
          />
          <button
            type="submit"
            disabled={starting || code.length !== 4}
            className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white transition hover:bg-primary-hover disabled:opacity-50"
          >
            <FaPlay className="h-3 w-3" />
            เริ่มทำ
          </button>
          {error && <p className="w-full text-sm text-red-600">{error}</p>}
        </form>
      )}
      {q.status === "in-progress" && (
        <Link href={sittingPath} className="mt-3 inline-block text-sm font-medium text-secondary hover:underline">
          ทำต่อ →
        </Link>
      )}
      {q.status === "submitted" && (
        <p className="mt-3 flex items-center gap-1.5 text-sm text-green-700">
          <FaCheckCircle className="h-3.5 w-3.5" /> ส่งแล้ว
        </p>
      )}
    </div>
  )
}
