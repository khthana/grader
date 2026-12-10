"use client"

import { useEffect, useState, useCallback } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import dynamic from "next/dynamic"
import { python } from "@codemirror/lang-python"
import { FaClock, FaCheck } from "react-icons/fa"
import type { ProblemListItem } from "@/lib/problems/repository"
import type { SubmissionListItem, SubmissionRecord } from "@/lib/submissions/repository"
import type { TestResult } from "@/types"
import { unitFailureItem, unitFailureLine, unitFailureReason } from "@/lib/grading/unit-text"
import { fullName } from "@/lib/users/name"
import { countedByStudent, NOT_COUNTED_MESSAGE } from "@/lib/submissions/counted"
import { compareByStudentId, groupParamOf, inQueue, parseGroupParam } from "@/lib/review/queue"
import { groupLabel } from "@/lib/quizzes/windows"

const CodeMirror = dynamic(() => import("@uiw/react-codemirror"), { ssr: false })

interface Props {
  problems: ProblemListItem[]
  /** The course's Groups for the queue filter (quizzes/windows.ts#quizGroups, #224). */
  groups: string[]
  courseSlug: string
}

// The avatar initial stays the name's first letter — a Title would give
// nearly everyone "น" (#131).
function initial(name: string) {
  return name.trim().charAt(0).toUpperCase()
}

function fmt(iso: string) {
  return new Date(iso).toLocaleString("th-TH", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
}

export function ReviewWorkbench({ problems, groups, courseSlug }: Props) {
  const router = useRouter()
  const searchParams = useSearchParams()

  const pid = Number.parseInt(searchParams.get("pid") ?? "", 10) || null
  const sid = Number.parseInt(searchParams.get("sid") ?? "", 10) || null
  // Find-a-Student (#224): the Group lives in the URL (a TA bookmarks their
  // section); the search text and the รอตรวจ toggle are page state, so both
  // survive switching Problem.
  // A `?group=` naming no current Group (stale bookmark, or a course showing no
  // Group select) means every Group — never a filter staff can't see or clear.
  const groupParam = parseGroupParam(searchParams.get("group"))
  const group = groupParam !== null && groups.length > 1 && groups.includes(groupParam) ? groupParam : null
  const [query, setQuery] = useState("")
  const [pendingOnly, setPendingOnly] = useState(false)

  const [queueItems, setQueueItems] = useState<SubmissionListItem[]>([])
  const [detail, setDetail] = useState<SubmissionRecord | null>(null)
  const [bonus, setBonus] = useState(0)
  const [saving, setSaving] = useState(false)
  const [loadingQueue, setLoadingQueue] = useState(false)
  const [loadingDetail, setLoadingDetail] = useState(false)

  const activeProblem = problems.find((p) => p.id === pid) ?? null
  // The Week filter follows the selected Problem, so the URL (`?pid=`) stays the one state.
  const weekNos = [...new Set(problems.map((p) => p.weekNo))].sort((a, b) => a - b)
  const activeWeekNo = activeProblem?.weekNo ?? weekNos[0] ?? null
  const weekProblems = problems.filter((p) => p.weekNo === activeWeekNo)
  const selectedItem = queueItems.find((s) => s.id === sid) ?? null
  // One row per Student — their Counted Submission (#223); earlier ones are
  // reachable from the centre panel, read-only.
  const allRows = countedByStudent(queueItems)
  const rows = allRows
    .filter((r) => inQueue(r.counted, { query, group, pendingOnly }))
    .sort((a, b) => compareByStudentId(a.counted, b.counted))
  const selectedRow = allRows.find((r) => r.history.some((s) => s.id === sid)) ?? null
  // Until the queue has the row (loading, refreshing after a save) treat the
  // selection as counted — the PUT refuses a non-counted one anyway (409).
  const viewingCounted = !selectedRow || selectedRow.counted.id === sid

  const fetchQueue = useCallback(
    (problemId: number) => {
      setLoadingQueue(true)
      setQueueItems([])
      fetch(`/api/courses/${courseSlug}/problems/${problemId}/submissions`)
        .then((r) => r.json())
        .then(({ submissions }) => setQueueItems(submissions ?? []))
        .catch(() => {})
        .finally(() => setLoadingQueue(false))
    },
    [courseSlug]
  )

  // Reset stale detail/bonus synchronously when the URL selection changes,
  // before paint — replaces two setState-in-effect resets. Clears detail on any
  // pid/sid change; clears bonus only when there is no full selection (matches
  // the prior effect, which set bonus from the fetched submission otherwise).
  const [prevSel, setPrevSel] = useState({ pid, sid })
  if (prevSel.pid !== pid || prevSel.sid !== sid) {
    setPrevSel({ pid, sid })
    setDetail(null)
    if (!pid || !sid) setBonus(0)
  }

  useEffect(() => {
    // Loads the queue (with its spinner) on every problem switch, not just on
    // mount — the synchronous spinner inside fetchQueue is intentional.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (pid) fetchQueue(pid)
  }, [pid, fetchQueue])

  useEffect(() => {
    if (!pid || !sid) return
    // Spinner on every selection change (not mount-only) — intentional.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoadingDetail(true)
    fetch(`/api/courses/${courseSlug}/problems/${pid}/submissions/${sid}`)
      .then((r) => r.json())
      .then(({ submission }: { submission: SubmissionRecord }) => {
        setDetail(submission ?? null)
        if (submission) {
          const auto = submission.pointsEarned ?? 0
          const effective = submission.manualScore ?? auto
          setBonus(effective - auto)
        }
      })
      .catch(() => {})
      .finally(() => setLoadingDetail(false))
  }, [courseSlug, pid, sid])

  function urlFor(next: { pid: number | null; sid?: number | null; group: string | null }) {
    const params = new URLSearchParams()
    if (next.pid) params.set("pid", String(next.pid))
    if (next.sid) params.set("sid", String(next.sid))
    const g = groupParamOf(next.group)
    if (g !== null) params.set("group", g)
    return `?${params.toString()}`
  }

  function selectProblem(newPid: number) {
    router.push(urlFor({ pid: newPid, group }))
  }

  function selectGroup(value: string) {
    router.replace(urlFor({ pid, sid, group: parseGroupParam(value) }))
  }

  // Picking a Week opens its first Problem.
  function selectWeek(weekNo: number) {
    const first = problems.find((p) => p.weekNo === weekNo)
    if (first) selectProblem(first.id)
  }

  function selectSubmission(newSid: number) {
    router.push(urlFor({ pid, sid: newSid, group }))
  }

  async function handleSave() {
    if (!pid || !sid || !detail || !viewingCounted) return
    setSaving(true)
    const auto = detail.pointsEarned ?? 0
    const manualScore = auto + bonus
    try {
      const res = await fetch(`/api/courses/${courseSlug}/problems/${pid}/submissions/${sid}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ manualScore }),
      })
      if (res.ok) {
        const { submission } = await res.json()
        setDetail(submission)
        fetchQueue(pid)
      }
    } finally {
      setSaving(false)
    }
  }

  const auto = detail?.pointsEarned ?? 0
  const pointsMax = detail?.pointsMax ?? 0
  // Cap the bonus at the problem's current max score — the same bound the
  // manual-score PUT validates against (#66) — so a valid stepper value never 400s.
  const bonusMax = Math.max(0, (activeProblem?.score ?? pointsMax) - auto)
  const total = auto + bonus
  const results = (detail?.results ?? []) as TestResult[]
  const alreadyReviewed = !!detail?.reviewedAt

  return (
    <div className="flex flex-col gap-4 font-thai">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-primary">ตรวจงาน</h1>
          {activeProblem && (
            <p className="mt-0.5 text-sm text-slate-500">
              สัปดาห์ {activeProblem.weekNo} ข้อ {activeProblem.problemNo} · {activeProblem.title}
            </p>
          )}
        </div>
        <div className="flex items-center gap-2">
          <span className="text-sm text-slate-500">สัปดาห์</span>
          <select
            aria-label="เลือกสัปดาห์"
            value={activeWeekNo ?? ""}
            onChange={(e) => selectWeek(Number(e.target.value))}
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            {weekNos.map((weekNo) => (
              <option key={weekNo} value={weekNo}>
                สัปดาห์ {weekNo}
              </option>
            ))}
          </select>
          <span className="ml-2 text-sm text-slate-500">เลือกโจทย์</span>
          <select
            aria-label="เลือกโจทย์"
            value={pid ?? ""}
            onChange={(e) => selectProblem(Number(e.target.value))}
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            {weekProblems.map((p) => (
              <option key={p.id} value={p.id}>
                ข้อ {p.problemNo}. {p.title}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* 3-column grid */}
      <div className="grid gap-4" style={{ gridTemplateColumns: "260px 1fr 300px" }}>
        {/* LEFT: Queue */}
        <div className="flex flex-col overflow-hidden rounded-xl border border-gray-200 bg-white">
          <div className="flex items-center justify-between border-b border-gray-100 px-4 py-3">
            <span className="text-sm font-medium text-slate-600">รายการส่งงาน</span>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-500">
              {rows.length === allRows.length ? rows.length : `${rows.length}/${allRows.length}`}
            </span>
          </div>
          {/* Find a Student (#224) */}
          <div className="flex flex-col gap-2 border-b border-gray-100 px-3 py-2.5">
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && rows.length === 1) selectSubmission(rows[0].counted.id)
              }}
              placeholder="ค้นหารหัส (เช่น 4 หลักท้าย) หรือชื่อ"
              aria-label="ค้นหานักศึกษา"
              className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            <div className="flex items-center gap-2">
              {groups.length > 1 && (
                <select
                  aria-label="เลือกกลุ่มเรียน"
                  value={groupParamOf(group) ?? ""}
                  onChange={(e) => selectGroup(e.target.value)}
                  className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  <option value="">ทุกกลุ่ม</option>
                  {groups.map((g) => (
                    <option key={g} value={groupParamOf(g) ?? ""}>
                      {groupLabel(g)}
                    </option>
                  ))}
                </select>
              )}
              <div className="ml-auto flex overflow-hidden rounded-lg border border-slate-200 text-xs">
                {([false, true] as const).map((pending) => (
                  <button
                    key={String(pending)}
                    type="button"
                    onClick={() => setPendingOnly(pending)}
                    className={`px-2.5 py-1 ${
                      pendingOnly === pending ? "bg-primary text-white" : "bg-white text-slate-500 hover:bg-slate-50"
                    }`}
                  >
                    {pending ? "รอตรวจ" : "ทั้งหมด"}
                  </button>
                ))}
              </div>
            </div>
          </div>
          {loadingQueue ? (
            <div className="py-10 text-center text-sm text-slate-400">กำลังโหลด...</div>
          ) : queueItems.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-400">ยังไม่มีการส่งงาน</div>
          ) : rows.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-400">ไม่พบนักศึกษาที่ตรงกับการค้นหา</div>
          ) : (
            <div className="flex flex-col overflow-y-auto">
              {rows.map(({ counted: s, history }) => {
                const active = selectedRow?.counted.id === s.id
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => selectSubmission(s.id)}
                    className={`flex items-center gap-3 border-l-2 px-4 py-3 text-left transition-colors hover:bg-slate-50 ${
                      active ? "border-blue-500 bg-blue-50" : "border-transparent"
                    }`}
                  >
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-orange-500 text-sm font-bold text-white">
                      {initial(s.studentName)}
                    </div>
                    <div className="min-w-0 flex-1">
                      {/* Student ID first — what staff look for in class (#224). */}
                      <p className="whitespace-nowrap font-mono text-sm font-semibold text-slate-700">
                        {s.studentIdCode ?? "–"}
                        {history.length > 1 && (
                          <span className="ml-1.5 font-thai text-xs font-normal text-slate-500">· ส่ง {history.length} ครั้ง</span>
                        )}
                      </p>
                      {/* Status chip sits on the name line, leaving line 1 to the ID. */}
                      <div className="mt-0.5 flex items-center gap-2">
                        <p className="min-w-0 flex-1 truncate text-xs text-slate-500">
                          {fullName({ title: s.studentTitle, name: s.studentName })}
                        </p>
                        {s.reviewedAt ? (
                          <span className="shrink-0 rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-700">
                            ตรวจแล้ว
                          </span>
                        ) : (
                          <span className="shrink-0 rounded-full bg-yellow-100 px-2 py-0.5 text-xs font-medium text-yellow-700">
                            รอตรวจ
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                )
              })}
            </div>
          )}
        </div>

        {/* CENTER: Code + Results */}
        <div className="flex min-w-0 flex-col gap-4">
          {!sid || (!detail && !loadingDetail) ? (
            <div className="flex flex-1 items-center justify-center rounded-xl border border-gray-200 bg-white py-24 text-sm text-slate-400">
              เลือกนักศึกษาจากรายการด้านซ้าย
            </div>
          ) : loadingDetail ? (
            <div className="flex flex-1 items-center justify-center rounded-xl border border-gray-200 bg-white py-24 text-sm text-slate-400">
              กำลังโหลด...
            </div>
          ) : (
            <>
              {/* Which of this Student's Submissions — earlier ones are view-only (#223). */}
              {selectedRow && selectedRow.history.length > 1 && (
                <div className="flex items-center gap-2 text-sm">
                  <span className="text-slate-500">การส่ง</span>
                  <select
                    aria-label="เลือกครั้งที่ส่ง"
                    value={sid ?? ""}
                    onChange={(e) => selectSubmission(Number(e.target.value))}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    {selectedRow.history.map((h, i) => (
                      <option key={h.id} value={h.id}>
                        ครั้งที่ {selectedRow.history.length - i} · {fmt(h.submittedAt)}
                        {i === 0 ? " (นับคะแนน)" : ""}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Code viewer */}
              <div className="overflow-hidden rounded-xl border border-gray-700 bg-[#1e1e2e]">
                <div className="flex items-center justify-between border-b border-gray-700/60 px-4 py-2.5">
                  <div className="flex items-center gap-2">
                    <span className="h-3 w-3 rounded-full bg-red-500" />
                    <span className="h-3 w-3 rounded-full bg-yellow-500" />
                    <span className="h-3 w-3 rounded-full bg-green-500" />
                    <span className="ml-2 font-mono text-sm text-slate-400">solution.py</span>
                  </div>
                  <span className="text-xs text-slate-500">Python · read-only</span>
                </div>
                <CodeMirror
                  value={detail?.code ?? ""}
                  theme="dark"
                  extensions={[python()]}
                  editable={false}
                  basicSetup={{
                    lineNumbers: true,
                    foldGutter: false,
                    dropCursor: false,
                    allowMultipleSelections: false,
                  }}
                />
              </div>

              {/* Test results */}
              {results.length > 0 && (
                <div className="rounded-xl border border-gray-200 bg-white p-4">
                  <div className="mb-3 flex items-center justify-between">
                    <h2 className="text-sm font-semibold text-slate-700">ผลการตรวจอัตโนมัติ</h2>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                        results.every((r) => r.passed)
                          ? "bg-green-100 text-green-700"
                          : "bg-yellow-100 text-yellow-700"
                      }`}
                    >
                      ผ่าน {results.filter((r) => r.passed).length}/{results.length} เคส
                    </span>
                  </div>
                  <div className="flex flex-col gap-2">
                    {results.map((r, i) => (
                      <div
                        key={r.testCaseId}
                        className={`flex items-start justify-between rounded-lg border p-3 ${
                          r.passed
                            ? "border-green-200 bg-green-50"
                            : "border-red-200 bg-red-50"
                        }`}
                      >
                        <div className="flex items-start gap-3">
                          <div
                            className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white ${
                              r.passed ? "bg-green-500" : "bg-red-500"
                            }`}
                          >
                            {r.passed ? "✓" : "✗"}
                          </div>
                          <div className="text-sm">
                            <p className={`font-medium ${r.passed ? "text-green-700" : "text-red-700"}`}>
                              {r.unitFailure ? (unitFailureItem(r.unitFailure) ?? "ตรวจไม่ได้") : `Test Case #${i + 1}`}
                            </p>
                            {!r.passed && r.unitFailure && (
                              <div className="mt-1 space-y-0.5 text-xs text-slate-600">
                                {r.unitFailure.message && <p>“{r.unitFailure.message}”</p>}
                                <p>{unitFailureReason(r.unitFailure)}</p>
                                {unitFailureLine(r.unitFailure) && <p>({unitFailureLine(r.unitFailure)})</p>}
                                {r.error && <pre className="whitespace-pre-wrap font-mono text-red-500">{r.error}</pre>}
                              </div>
                            )}
                            {!r.passed && !r.unitFailure && (
                              <div className="mt-1 space-y-0.5 font-mono text-xs text-slate-500">
                                <p>คาดหวัง: {r.expectedOutput || "(ว่าง)"}</p>
                                <p>ได้: {r.actualOutput || "(ว่าง)"}</p>
                                {r.error && <p className="text-red-500">Error: {r.error}</p>}
                              </div>
                            )}
                          </div>
                        </div>
                        {r.executionTime > 0 && (
                          <span className="shrink-0 text-xs text-slate-400">{r.executionTime} ms</span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* RIGHT: Grading panel */}
        <div className={`flex flex-col gap-4 ${!detail ? "pointer-events-none opacity-40" : ""}`}>
          <div className="rounded-xl border border-gray-200 bg-white p-5">
            {/* Student info */}
            {selectedItem && (
              <div className="mb-4 flex items-center gap-3 border-b border-gray-100 pb-4">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-orange-500 text-base font-bold text-white">
                  {initial(selectedItem.studentName)}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold text-slate-800">{fullName({ title: selectedItem.studentTitle, name: selectedItem.studentName })}</p>
                  <p className="font-mono text-xs text-slate-400">{selectedItem.studentIdCode ?? "–"}</p>
                </div>
                {alreadyReviewed ? (
                  <span className="shrink-0 rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-700">
                    ตรวจแล้ว
                  </span>
                ) : (
                  <span className="shrink-0 rounded-full bg-yellow-100 px-2 py-0.5 text-xs font-medium text-yellow-700">
                    รอตรวจ
                  </span>
                )}
              </div>
            )}

            {/* Meta */}
            {detail && (
              <div className="mb-4 flex flex-col gap-1.5 border-b border-gray-100 pb-4 text-xs text-slate-500">
                <div className="flex items-center gap-1.5">
                  <FaClock className="h-3 w-3" />
                  ส่ง {fmt(detail.submittedAt)}
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="font-mono text-slate-400">{"<>"}</span>
                  {detail.language}
                  {detail.isLate && (
                    <span className="ml-1 rounded-full bg-yellow-100 px-1.5 py-0.5 text-yellow-700">
                      ส่งช้า
                    </span>
                  )}
                </div>
              </div>
            )}

            {/* Auto score */}
            <div className="mb-4 border-b border-gray-100 pb-4">
              <div className="mb-2 flex items-baseline justify-between">
                <span className="text-sm text-slate-500">คะแนนอัตโนมัติ</span>
                <span className="text-xl font-bold text-blue-600">
                  {auto}
                  <span className="text-sm font-normal text-slate-400">/{pointsMax}</span>
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  className="h-full rounded-full bg-blue-500 transition-all"
                  style={{ width: `${pointsMax > 0 ? (auto / pointsMax) * 100 : 0}%` }}
                />
              </div>
            </div>

            {detail && !viewingCounted ? (
              <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-700">
                {NOT_COUNTED_MESSAGE}
              </p>
            ) : (
            <>
            {/* Bonus stepper */}
            <div className="mb-4 border-b border-gray-100 pb-4">
              <p className="mb-2 text-sm text-slate-500">คะแนนพิเศษจากอาจารย์</p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setBonus((b) => Math.max(0, b - 1))}
                  disabled={bonus <= 0}
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-gray-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                >
                  −
                </button>
                <input
                  type="number"
                  min={0}
                  max={bonusMax}
                  value={bonus}
                  onChange={(e) => {
                    const v = Math.max(0, Math.min(bonusMax, Number(e.target.value) || 0))
                    setBonus(v)
                  }}
                  className="w-16 rounded-lg border border-gray-200 px-2 py-1.5 text-center text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <button
                  type="button"
                  onClick={() => setBonus((b) => Math.min(bonusMax, b + 1))}
                  disabled={bonus >= bonusMax}
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-gray-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                >
                  +
                </button>
                {bonusMax === 0 && (
                  <span className="text-xs text-slate-400">full marks</span>
                )}
              </div>
            </div>

            {/* Total */}
            <div className="flex items-center justify-between rounded-xl bg-blue-50 px-4 py-3">
              <span className="text-sm font-medium text-slate-600">คะแนนรวม</span>
              <span className="text-2xl font-bold text-primary">
                {total}
                <span className="ml-1 text-sm font-normal text-slate-400">คะแนน</span>
              </span>
            </div>
            </>
            )}
          </div>

          {/* Save button — only the Counted Submission is scored (#223). */}
          {(!detail || viewingCounted) && (
          <button
            type="button"
            onClick={handleSave}
            disabled={saving || !detail}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-3 font-semibold text-white hover:bg-primary-hover disabled:opacity-50"
          >
            <FaCheck className="h-4 w-4" />
            {saving ? "กำลังบันทึก..." : alreadyReviewed ? "บันทึกการแก้ไข" : "บันทึกผลการตรวจ"}
          </button>
          )}
        </div>
      </div>
    </div>
  )
}
