"use client"

import { Fragment, useEffect, useState } from "react"
import { FaFileExcel, FaSyncAlt } from "react-icons/fa"
import { mistakeLabels, passLabel, scenarioLabel, type GameReport, type ScenarioResult } from "@/lib/usecase-game/report"
import type { GameCheck } from "@/lib/usecase-game/repository"

const toolButton =
  "inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm text-slate-700 transition hover:bg-slate-50"

/**
 * Staff (TA reads): the Use Case Game report (#14) — the class's mistakes by
 * spot (refresh during class; one scenario or all), each Student's first
 * passing run per scenario, and a Student's every check on click. Excel export.
 */
export function GameReportPanel({ courseSlug }: { courseSlug: string }) {
  const api = `/api/courses/${courseSlug}/usecase-game/report`
  const [scenario, setScenario] = useState<string | null>(null)
  const [report, setReport] = useState<GameReport | null>(null)
  const [loadedAt, setLoadedAt] = useState<Date | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [reloads, setReloads] = useState(0)

  useEffect(() => {
    let cancelled = false
    const query = scenario === null ? "" : `?scenario=${encodeURIComponent(scenario)}`
    fetch(`${api}${query}`, { cache: "no-store" })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(body.error)
        if (cancelled) return
        setReport(body)
        setLoadedAt(new Date())
        setError(null)
      })
      .catch(() => !cancelled && setError("โหลดรายงานไม่สำเร็จ"))
      .finally(() => !cancelled && setLoading(false))
    return () => {
      cancelled = true
    }
  }, [api, scenario, reloads])

  const reload = () => {
    setLoading(true)
    setReloads((n) => n + 1)
  }

  if (!report) return <p className="text-sm text-slate-400">{error ?? "กำลังโหลด..."}</p>

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-3">
        <select
          value={scenario ?? "*"}
          onChange={(e) => {
            setLoading(true)
            setScenario(e.target.value === "*" ? null : e.target.value)
          }}
          className="rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-sm text-slate-700"
          aria-label="โจทย์ของจุดผิดรวม"
        >
          <option value="*">ทุกโจทย์</option>
          {report.scenarios.map((s) => (
            <option key={s.id} value={s.id}>
              {scenarioLabel(s)}
            </option>
          ))}
        </select>
        <button onClick={reload} disabled={loading} className={toolButton}>
          <FaSyncAlt className={`h-3.5 w-3.5 text-slate-500 ${loading ? "animate-spin" : ""}`} />
          รีเฟรช
        </button>
        {loadedAt && (
          <span className="text-xs text-slate-400">
            ข้อมูลเมื่อ {loadedAt.toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
          </span>
        )}
        {error && <span className="text-sm text-red-600">{error}</span>}
        <a href={`${api}/export${scenario === null ? "" : `?scenario=${encodeURIComponent(scenario)}`}`} className={`${toolButton} ml-auto`}>
          <FaFileExcel className="h-3.5 w-3.5 text-green-700" />
          ส่งออก Excel
        </a>
      </div>

      <ClassMistakes report={report} />
      <StudentTable report={report} api={api} />
      <p className="text-xs text-slate-400">ผลเกมไม่ถูกนำไปลงสมุดคะแนน — ใช้ไฟล์ Excel ให้คะแนนการมีส่วนร่วมเองได้</p>
    </div>
  )
}

function ClassMistakes({ report }: { report: GameReport }) {
  const scenarioById = new Map(report.scenarios.map((s) => [s.id, s]))
  const top = report.mistakes[0]?.students ?? 0
  return (
    <section className="rounded-xl border border-gray-200 bg-white p-4">
      <h2 className="mb-1 text-base font-semibold text-slate-800">จุดผิดรวมของห้อง</h2>
      <p className="mb-3 text-xs text-slate-500">นับจำนวนคนที่เคยผิดตำแหน่งนั้น รวมคนที่ยังไม่ผ่าน เรียงจากมากไปน้อย</p>
      {report.mistakes.length === 0 ? (
        <p className="py-6 text-center text-sm text-slate-400">ยังไม่มีจุดผิด</p>
      ) : (
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-slate-500">
            <tr>
              <th className="py-1.5 pr-3 font-medium">ตำแหน่ง</th>
              <th className="py-1.5 pr-3 font-medium">โจทย์</th>
              <th className="w-1/3 py-1.5 pr-3 font-medium">จำนวนคน</th>
              <th className="py-1.5 text-right font-medium">ครั้ง</th>
            </tr>
          </thead>
          <tbody>
            {report.mistakes.map((m) => (
              <tr key={`${m.scenario}|${m.spot}`} className="border-t border-gray-100">
                <td className="py-1.5 pr-3 text-slate-800">{m.label}</td>
                <td className="py-1.5 pr-3 text-slate-500">{scenarioById.has(m.scenario) ? scenarioLabel(scenarioById.get(m.scenario)!) : m.scenario}</td>
                <td className="py-1.5 pr-3">
                  <div className="flex items-center gap-2">
                    <div className="h-2 rounded bg-primary/70" style={{ width: `${(m.students / top) * 100}%`, minWidth: 4 }} />
                    <span className="text-slate-700">{m.students}</span>
                  </div>
                </td>
                <td className="py-1.5 text-right text-slate-500">{m.times}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}

function ResultCell({ result }: { result: ScenarioResult | undefined }) {
  if (!result) return <span className="text-slate-300">ยังไม่เล่น</span>
  if (!result.passed) return <span className="text-amber-700">{passLabel(false)} · ตรวจ {result.checksMade} รอบ</span>
  return (
    <span className="text-slate-700">
      <span className="font-medium text-green-700">{passLabel(true)}</span> · ตรวจ {result.checks} รอบ · เฉลย {result.reveals}
      {result.replays > 0 && <span className="text-slate-500"> · เล่นซ้ำ {result.replays}</span>}
    </span>
  )
}

function StudentTable({ report, api }: { report: GameReport; api: string }) {
  const [open, setOpen] = useState<number | null>(null)
  const cols = report.scenarios.length + 3
  return (
    <section className="rounded-xl border border-gray-200 bg-white p-4">
      <h2 className="mb-1 text-base font-semibold text-slate-800">รายคน</h2>
      <p className="mb-3 text-xs text-slate-500">ผลของการเล่นครั้งแรกที่ผ่าน (ไม่ใช่ผลดีที่สุด) · กดชื่อเพื่อดูทุกรอบตรวจ</p>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-slate-500">
            <tr>
              <th className="py-1.5 pr-3 font-medium">รหัส</th>
              <th className="py-1.5 pr-3 font-medium">ชื่อ</th>
              <th className="py-1.5 pr-3 font-medium">กลุ่ม</th>
              {report.scenarios.map((s) => (
                <th key={s.id} className="py-1.5 pr-3 font-medium">
                  {scenarioLabel(s)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {report.students.map((s) => (
              <Fragment key={s.userId}>
                <tr className="border-t border-gray-100">
                  <td className="py-1.5 pr-3 text-slate-500">{s.sid}</td>
                  <td className="py-1.5 pr-3">
                    <button
                      onClick={() => setOpen(open === s.userId ? null : s.userId)}
                      className="text-left text-secondary hover:underline"
                      aria-expanded={open === s.userId}
                    >
                      {s.name}
                    </button>
                  </td>
                  <td className="py-1.5 pr-3 text-slate-500">{s.group}</td>
                  {report.scenarios.map((sc) => (
                    <td key={sc.id} className="py-1.5 pr-3">
                      <ResultCell result={s.results[sc.id]} />
                    </td>
                  ))}
                </tr>
                {open === s.userId && (
                  <tr>
                    <td colSpan={cols} className="bg-slate-50 px-3 py-2">
                      <History url={`${api}/students/${s.userId}`} />
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

function History({ url }: { url: string }) {
  const [checks, setChecks] = useState<GameCheck[] | null>(null)
  const [error, setError] = useState(false)
  useEffect(() => {
    let cancelled = false
    fetch(url, { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) throw new Error()
        const body = await res.json()
        if (!cancelled) setChecks(body.checks)
      })
      .catch(() => !cancelled && setError(true))
    return () => {
      cancelled = true
    }
  }, [url])

  if (error) return <p className="text-sm text-red-600">โหลดประวัติไม่สำเร็จ</p>
  if (!checks) return <p className="text-sm text-slate-400">กำลังโหลด...</p>
  if (checks.length === 0) return <p className="text-sm text-slate-400">ยังไม่มีรอบตรวจ</p>
  return (
    <table className="w-full text-xs">
      <thead className="text-left text-slate-500">
        <tr>
          <th className="py-1 pr-3 font-medium">โจทย์</th>
          <th className="py-1 pr-3 font-medium">การเล่น</th>
          <th className="py-1 pr-3 font-medium">รอบตรวจ</th>
          <th className="py-1 pr-3 font-medium">เวลา</th>
          <th className="py-1 pr-3 font-medium">ผล</th>
          <th className="py-1 pr-3 font-medium">เฉลยจุด</th>
          <th className="py-1 font-medium">จุดผิด</th>
        </tr>
      </thead>
      <tbody>
        {checks.map((c) => (
          <tr key={`${c.scenario}|${c.runNo}|${c.checkNo}`} className="border-t border-gray-200 align-top">
            <td className="py-1 pr-3">{c.scenario}</td>
            <td className="py-1 pr-3">{c.runNo}</td>
            <td className="py-1 pr-3">{c.checkNo}</td>
            <td className="py-1 pr-3 whitespace-nowrap">{new Date(c.checkedAt).toLocaleString("th-TH", { timeZone: "Asia/Bangkok" })}</td>
            <td className="py-1 pr-3">{c.passed ? <span className="text-green-700">{passLabel(true)}</span> : passLabel(false)}</td>
            <td className="py-1 pr-3">{c.revealsUsed}</td>
            <td className="py-1 text-slate-600">{mistakeLabels(c) || "—"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
