"use client"

import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { useCallback, useEffect, useState } from "react"
import {
  isBannerEmpty,
  toVerify,
  type ReverifyBanner as Banner,
  type ReverifyQuiz,
} from "@/lib/graded-quizzes/reverify"

const formatOpening = (iso: string) =>
  new Date(iso).toLocaleString("th-TH", { timeZone: "Asia/Bangkok", dateStyle: "medium", timeStyle: "short" })

type Progress = { done: number; total: number; current: string }

/**
 * Every course page, managers only (#180): quizzes verified on another compiler /
 * Valgrind need verifying again ("verify ทั้งหมด" runs the per-quiz verify one at a
 * time), ones left pending are verified again, failed ones link to their report.
 */
export function ReverifyBanner({ courseSlug, coursePath }: { courseSlug: string; coursePath: string }) {
  const router = useRouter()
  const pathname = usePathname()
  const [banner, setBanner] = useState<Banner | null>(null)
  const [progress, setProgress] = useState<Progress | null>(null)
  const [result, setResult] = useState<string | null>(null)
  const running = progress !== null

  const load = useCallback(async () => {
    const res = await fetch(`/api/courses/${courseSlug}/graded-quizzes/reverify`)
    if (res.ok) setBanner((await res.json()).banner)
  }, [courseSlug])

  // The layout stays mounted between course pages: read the banner again on each page,
  // so a quiz verified from its own page leaves it.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the state is set once the response arrives
    void load()
  }, [load, pathname])

  // Moving between course pages keeps the run going (the layout stays); closing or reloading the tab cuts it short.
  useEffect(() => {
    if (!running) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [running])

  async function verifyAll(quizzes: ReverifyQuiz[]) {
    let skipped = 0
    let failedCalls = 0
    let unreachable = false
    setResult(null)
    for (const [i, q] of quizzes.entries()) {
      setProgress({ done: i, total: quizzes.length, current: q.title })
      const res = await fetch(`/api/courses/${courseSlug}/graded-quizzes/${q.id}/verify`, { method: "POST" })
      const body = await res.json().catch(() => ({}))
      if (body.reason === "verifying") skipped++ // someone else is verifying it
      else if (res.status === 404) continue // deleted meanwhile: nothing to verify
      else if (!res.ok) failedCalls++
      else if (body.gradedQuiz?.verifyStatus === "pending") {
        unreachable = true // the Verifier stopped answering: the rest would only turn pending too
        break
      }
    }
    setProgress(null)
    const notes = [
      unreachable && "ติดต่อ Verifier ไม่ได้ — หยุดไว้ก่อน ลองใหม่เมื่อ Verifier กลับมา",
      skipped > 0 && `ข้าม ${skipped} ชุดที่มีผู้กำลัง verify อยู่`,
      failedCalls > 0 && `verify ไม่สำเร็จ ${failedCalls} ชุด`,
    ]
    setResult(notes.filter(Boolean).join(" · ") || null)
    await load()
    router.refresh()
  }

  if (!banner || (isBannerEmpty(banner) && !result)) return null
  const queue = toVerify(banner)

  return (
    <div className="mb-4 space-y-2 font-thai print:hidden">
      {queue.length > 0 && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-medium">
              {banner.changed.length > 0 &&
                `มีข้อสอบ ${banner.changed.length} ชุดต้อง verify ใหม่ (compiler หรือ Valgrind ของ Verifier เปลี่ยน)`}
              {banner.changed.length > 0 && banner.pending.length > 0 && " · "}
              {banner.pending.length > 0 && `รอ verify ${banner.pending.length} ชุด (ติดต่อ Verifier ไม่ได้ครั้งก่อน)`}
            </p>
            <button
              type="button"
              disabled={running}
              onClick={() => verifyAll(queue)}
              className="rounded-lg bg-amber-600 px-3 py-1.5 text-white hover:bg-amber-700 disabled:opacity-60"
            >
              {running ? `กำลัง verify ${progress.done + 1}/${progress.total}` : "verify ทั้งหมด"}
            </button>
          </div>
          {running && <p className="mt-1 text-xs">กำลัง verify: {progress.current} — อย่าปิดหรือโหลดหน้านี้ใหม่</p>}
          <QuizList quizzes={queue} coursePath={coursePath} />
        </div>
      )}
      {banner.failed.length > 0 && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          <p className="font-medium">verify ไม่ผ่าน {banner.failed.length} ชุด — ดูรายงานแล้วแก้ไฟล์ข้อสอบ</p>
          <QuizList quizzes={banner.failed} coursePath={coursePath} />
        </div>
      )}
      {result && <p className="text-xs text-slate-500">{result}</p>}
    </div>
  )
}

function QuizList({ quizzes, coursePath }: { quizzes: ReverifyQuiz[]; coursePath: string }) {
  return (
    <ul className="mt-2 space-y-0.5 text-xs">
      {quizzes.map((q) => (
        <li key={q.id}>
          <Link href={`${coursePath}/graded-quizzes/${q.id}`} className="underline hover:no-underline">
            {q.title}
          </Link>
          {q.scheduledAt && <span className="ml-2">สอบ {formatOpening(q.scheduledAt)}</span>}
        </li>
      ))}
    </ul>
  )
}
