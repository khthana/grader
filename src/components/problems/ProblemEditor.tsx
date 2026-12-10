"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import {
  FaArrowLeft,
  FaPlus,
  FaTrash,
  FaEyeSlash,
  FaEye,
  FaSave,
  FaPlay,
  FaMagic,
} from "react-icons/fa"
import { useToast } from "@/components/shell/ToastProvider"
import { MarkdownField } from "@/components/ui/MarkdownField"
import { MarkdownContent } from "@/components/ui/MarkdownContent"
import { SolutionEditor } from "@/components/editor/SolutionEditor"
import { UnitCheckReportView } from "@/components/editor/UnitCheckReportView"
import { allItemsPassed, tooManyTestItems, unitReferenceHeadline } from "@/lib/grading/unit-text"
import { countTestItems } from "@/lib/grading/unit-check"
import type { UnitCheckReport } from "@/types"
import { commentLine, getLanguageConfig } from "@/lib/languages"
import { DateTimeField } from "@/components/windows/DateTimeField"
import { fromTimeDraft, timeDraftsValid, toTimeDraft } from "@/lib/time/input"
import { setAllHidden, visibleCaseCount } from "@/lib/problems/hidden-cases"
import {
  canGenerateTests,
  isProblemTypeAllowed,
  toProblemType,
  type ProblemType,
} from "@/lib/problems/problem-type"
import { DEFAULT_TEST_CASE_SCORE, problemMaxScore, testCaseScore } from "@/lib/problems/score"
import { parsePolicyTerms } from "@/lib/code-policy"
import { aiKeyBadgeLabel, type AiKeyBadge } from "@/lib/llm/ai-key-badge"
import { problemsListPath } from "@/lib/problems/list-path"

interface TestCaseForm {
  id?: number
  input: string
  expectedOutput: string
  isHidden: boolean
  score: number
  sortOrder: number
}

interface WeekOption {
  id: number
  weekNo: number
  topic: string
}

interface Props {
  courseSlug: string
  coursePath: string
  courseLanguage: string
  // Which key "สร้างด้วย AI" will use (#175); null = none, the button hides.
  aiKey: AiKeyBadge | null
  weeks: WeekOption[]
  mode: "create" | "edit"
  // A TA's view of the whole Problem (#221): every field shown, nothing
  // editable, no save / delete / รันเฉลย / AI controls. Writes stay manage-only
  // on the server either way.
  readOnly?: boolean
  initialWeekId?: number
  referenceSolution?: string
  problem?: {
    id: number
    title: string
    description: string
    inputSpec: string
    outputSpec: string
    score: number
    dueAt: string | null
    closeAt: string | null
    language: string
    weekId: number
    problemType: ProblemType
    functionName: string
    starterCode: string
    unitTestCode: string
    blacklist: string[]
    whitelist: string[]
    testCases: Array<Omit<TestCaseForm, "score"> & { score?: number }>
  }
}

function emptyCase(sortOrder: number): TestCaseForm {
  return { input: "", expectedOutput: "", isHidden: false, score: DEFAULT_TEST_CASE_SCORE, sortOrder }
}

export function ProblemEditor({ courseSlug, coursePath, courseLanguage, aiKey, weeks, mode, readOnly = false, initialWeekId, referenceSolution: initialRefSolution, problem }: Props) {
  const router = useRouter()
  const { notify } = useToast()

  // Problems are server-authoritative on language (#63): a problem always uses
  // its course's language, so it is shown read-only here, never picked. Unit
  // mode + AI generation are Python-only (#64) — the same capability rules the
  // server enforces (#86).
  const language = courseLanguage
  const unitTestsAvailable = isProblemTypeAllowed("unit", courseLanguage)

  const defaultWeekId = problem?.weekId ?? initialWeekId ?? weeks[0]?.id
  const [title, setTitle] = useState(problem?.title ?? "")
  const [description, setDescription] = useState(problem?.description ?? "")
  const [inputSpec, setInputSpec] = useState(problem?.inputSpec ?? "")
  const [outputSpec, setOutputSpec] = useState(problem?.outputSpec ?? "")
  const [weekId] = useState(defaultWeekId)
  const [score, setScore] = useState(problem?.score ?? 10)
  const [dueAt, setDueAt] = useState(toTimeDraft(problem?.dueAt))
  const [closeAt, setCloseAt] = useState(toTimeDraft(problem?.closeAt))
  const [cases, setCases] = useState<TestCaseForm[]>(
    problem?.testCases.length
      ? problem.testCases.map((tc) => ({ ...tc, score: testCaseScore(tc.score) }))
      : [emptyCase(0)]
  )
  const [problemType, setProblemType] = useState<ProblemType>(
    unitTestsAvailable ? toProblemType(problem?.problemType) : "io"
  )
  const aiAvailable = canGenerateTests(problemType, courseLanguage)
  const [functionName, setFunctionName] = useState(problem?.functionName ?? "")
  const [starterCode, setStarterCode] = useState(problem?.starterCode ?? "")
  const [unitTestCode, setUnitTestCode] = useState(problem?.unitTestCode ?? "")
  // A warning, never a block (#171): past ~50 Test Items Piston's output limit
  // cuts the Unit Check short.
  const unitItemWarning = tooManyTestItems(countTestItems(unitTestCode))
  // io: the sum of test-case scores (read-only); unit: the editable score (#66).
  const maxScore = problemMaxScore({ problemType, score: Number(score) || 0, testCases: cases })
  const [blacklist, setBlacklist] = useState<string[]>(problem?.blacklist ?? [])
  const [whitelist, setWhitelist] = useState<string[]>(problem?.whitelist ?? [])
  const [blacklistDraft, setBlacklistDraft] = useState("")
  const [whitelistDraft, setWhitelistDraft] = useState("")
  const [refSolution, setRefSolution] = useState(initialRefSolution ?? "")
  const [codeTab, setCodeTab] = useState<"starter" | "ref">("ref")
  const [generating, setGenerating] = useState(false)
  const [llmUnavailable, setLlmUnavailable] = useState(false)
  const [saving, setSaving] = useState(false)
  type RefResult = { stdout: string; stderr: string; ok: boolean }
  const [refResults, setRefResults] = useState<RefResult[] | null>(null)
  // "รันเฉลย" in unit mode (#170): the Reference Solution's Unit Check.
  const [unitReport, setUnitReport] = useState<UnitCheckReport | null>(null)
  const [verifying, setVerifying] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})

  const activeWeek = weeks.find((w) => w.id === weekId)

  function addCase() {
    setCases((prev) => [...prev, emptyCase(prev.length)])
  }

  function removeCase(idx: number) {
    setCases((prev) => prev.filter((_, i) => i !== idx).map((c, i) => ({ ...c, sortOrder: i })))
  }

  function updateCase(idx: number, patch: Partial<TestCaseForm>) {
    setCases((prev) => prev.map((c, i) => (i === idx ? { ...c, ...patch } : c)))
  }

  async function handleRunReference() {
    if (!refSolution.trim()) {
      notify("error", "กรุณากรอกเฉลยอ้างอิงก่อนรัน")
      return
    }
    setVerifying(true)
    setRefResults(null)
    setUnitReport(null)
    try {
      const body =
        problemType === "unit"
          ? { code: refSolution, problemType, unitTestCode }
          : { code: refSolution, inputs: cases.map((c) => c.input) }
      const res = await fetch(`/api/courses/${courseSlug}/problems/run-reference`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      })
      if (!res.ok) {
        notify("error", "รันเฉลยไม่สำเร็จ")
        return
      }
      const data = await res.json()
      if (problemType === "unit") {
        const report = data.report as UnitCheckReport
        setUnitReport(report)
        notify(allItemsPassed(report) ? "success" : "error", `เฉลย: ${unitReferenceHeadline(report)}`)
        return
      }
      const outputs = data.outputs as RefResult[]
      setCases((prev) =>
        prev.map((c, i) => {
          const r = outputs[i]
          if (!r || !r.ok || c.expectedOutput.trim()) return c
          return { ...c, expectedOutput: r.stdout }
        })
      )
      setRefResults(outputs)
    } catch {
      notify("error", "รันเฉลยไม่สำเร็จ")
    } finally {
      setVerifying(false)
    }
  }

  async function handleGenerate() {
    if (!title.trim()) {
      notify("error", "กรุณากรอกชื่อโจทย์ก่อนสร้างด้วย AI")
      return
    }
    setGenerating(true)
    try {
      const body = problem?.id
        ? { problemId: problem.id, problemType }
        : { title, description, inputSpec, outputSpec, problemType }
      const res = await fetch(`/api/courses/${courseSlug}/problems/generate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      })
      if (res.status === 503) {
        setLlmUnavailable(true)
        notify("error", "ยังไม่ได้ตั้งค่า API key ของ LLM")
        return
      }
      if (!res.ok) {
        // A failing Personal AI Key says why and where to fix it (#173).
        const err = (await res.json().catch(() => null)) as { reason?: string; error?: string } | null
        notify("error", err?.reason === "personal-key" && err.error ? err.error : "สร้างด้วย AI ไม่สำเร็จ")
        return
      }
      const data = await res.json() as
        | { solution: string; inputs: string[] }
        | { solution: string; unitTestCode: string }
      setRefSolution(data.solution)
      if ("unitTestCode" in data) {
        setUnitTestCode(data.unitTestCode)
        setUnitReport(null)
        notify("success", "AI สร้าง Unit Test Code เรียบร้อย — กด 'รันเฉลย' เพื่อตรวจสอบ")
      } else {
        setCases(data.inputs.map((input, i) => ({ ...emptyCase(i), input })))
        setRefResults(null)
        notify("success", "AI สร้าง test cases เรียบร้อย — กด 'รันเฉลย' เพื่อเติม output")
      }
    } catch {
      notify("error", "สร้างด้วย AI ไม่สำเร็จ")
    } finally {
      setGenerating(false)
    }
  }

  function handleApplyAllFromRef() {
    if (!refResults) return
    setCases((prev) =>
      prev.map((c, i) => {
        const r = refResults[i]
        if (!r || !r.ok) return c
        return { ...c, expectedOutput: r.stdout }
      })
    )
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (readOnly) return
    // A malformed time is already said under its field.
    if (!timeDraftsValid([dueAt, closeAt])) return
    setErrors({})
    setSaving(true)

    const payload = {
      title: title.trim(),
      weekId,
      score: maxScore,
      description: description.trim(),
      inputSpec: inputSpec.trim(),
      outputSpec: outputSpec.trim(),
      dueAt: fromTimeDraft(dueAt),
      closeAt: fromTimeDraft(closeAt),
      language,
      referenceSolution: refSolution,
      problemType,
      functionName: functionName.trim(),
      starterCode,
      unitTestCode,
      // A term still in the box (typed, Enter not pressed) is saved too.
      blacklist: withDraftTag(blacklist, blacklistDraft),
      whitelist: withDraftTag(whitelist, whitelistDraft),
      testCases:
        problemType === "unit"
          ? []
          : cases.map((c, i) => ({
              input: c.input,
              expectedOutput: c.expectedOutput,
              isHidden: c.isHidden,
              score: c.score,
              sortOrder: i,
            })),
    }

    const url =
      mode === "create"
        ? `/api/courses/${courseSlug}/problems`
        : `/api/courses/${courseSlug}/problems/${problem!.id}`
    const method = mode === "create" ? "POST" : "PUT"

    const res = await fetch(url, {
      method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    })

    setSaving(false)

    if (!res.ok) {
      const body = await res.json().catch(() => ({}))
      if (body.errors) setErrors(body.errors)
      else notify("error", "บันทึกไม่สำเร็จ กรุณาลองใหม่อีกครั้ง")
      return
    }

    notify("success", mode === "create" ? "สร้างโจทย์เรียบร้อยแล้ว" : "บันทึกโจทย์เรียบร้อยแล้ว")
    router.push(problemsListPath(coursePath, activeWeek?.weekNo))
    router.refresh()
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-6 font-thai">
      {/* Header */}
      <div className="flex items-center gap-3">
        <Link
          href={problemsListPath(coursePath, activeWeek?.weekNo)}
          className="flex items-center gap-1.5 text-sm text-slate-400 hover:text-slate-600"
        >
          <FaArrowLeft className="h-3 w-3" />
          กลับ
        </Link>
        <h1 className="text-2xl font-semibold text-primary">
          {readOnly ? "ดูโจทย์" : mode === "create" ? "สร้างโจทย์ใหม่" : "แก้ไขโจทย์"}
        </h1>
        {readOnly && (
          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-500">
            อ่านอย่างเดียว
          </span>
        )}
      </div>

      {/* Two-column grid — a disabled fieldset makes every native control read-only. */}
      <fieldset disabled={readOnly} className="m-0 min-w-0 border-0 p-0">
      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        {/* Left column */}
        <div className="flex flex-col gap-6">
          {/* Problem info card */}
          <div className="rounded-xl border border-gray-200 bg-white p-5">
            <h2 className="mb-4 text-base font-semibold text-slate-700">ข้อมูลโจทย์</h2>
            <div className="flex flex-col gap-4">
              <Field label="ชื่อโจทย์ *" error={errors.title}>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="เช่น Hello World"
                  className="input-base w-full"
                />
              </Field>
              <Field label="คำอธิบายโจทย์">
                {readOnly ? (
                  <div className="rounded-lg border border-gray-200 p-3">
                    {description ? <MarkdownContent content={description} /> : <span className="text-sm text-slate-400">–</span>}
                  </div>
                ) : (
                  <MarkdownField
                    value={description}
                    onChange={setDescription}
                    placeholder="รองรับ Markdown — เช่น **ตัวหนา**, | ตาราง |, `code`"
                  />
                )}
              </Field>
              {problemType === "io" && (
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="รูปแบบ Input">
                    <textarea
                      value={inputSpec}
                      onChange={(e) => setInputSpec(e.target.value)}
                      rows={3}
                      placeholder="เช่น บรรทัดแรกเป็นจำนวนเต็ม n..."
                      className="input-base w-full resize-y"
                    />
                  </Field>
                  <Field label="รูปแบบ Output">
                    <textarea
                      value={outputSpec}
                      onChange={(e) => setOutputSpec(e.target.value)}
                      rows={3}
                      placeholder="เช่น พิมพ์ตัวเลขผลรวม..."
                      className="input-base w-full resize-y"
                    />
                  </Field>
                </div>
              )}
            </div>
          </div>

          {/* Code card — tabbed: Starter Code / เฉลยอ้างอิง */}
          <div className="rounded-xl border border-gray-200 bg-white p-5">
            {readOnly ? (
              <div className="flex flex-col gap-4">
                <SolutionEditor value={starterCode} label="Starter Code" language={language} readOnly />
                <SolutionEditor value={refSolution} label="เฉลยอ้างอิง" language={language} readOnly />
              </div>
            ) : (
            <>
            <div className="mb-3 flex items-center gap-1">
              {(["starter", "ref"] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setCodeTab(tab)}
                  className={`rounded-md px-3 py-1 text-sm font-medium transition-colors ${
                    codeTab === tab
                      ? "bg-primary text-white"
                      : "text-slate-500 hover:text-slate-700"
                  }`}
                >
                  {tab === "starter" ? "Starter Code" : "เฉลยอ้างอิง"}
                </button>
              ))}
            </div>
            {codeTab === "starter" ? (
              <>
                <p className="mb-3 text-xs text-slate-400">
                  Code เริ่มต้นที่นักศึกษาจะเห็นเมื่อเปิดโจทย์ครั้งแรก (ใส่หรือไม่ใส่ก็ได้)
                </p>
                <SolutionEditor
                  value={starterCode}
                  onChange={setStarterCode}
                  label="Starter Code"
                  language={language}
                  placeholder={commentLine(language, `โค้ดตั้งต้นสำหรับนักศึกษา เช่น ${getLanguageConfig(language).starterHint}`)}
                />
              </>
            ) : (
              <>
                <p className="mb-3 text-xs text-slate-400">
                  เฉลยนี้จัดเก็บในระบบเพื่อใช้ตรวจสอบ test cases — นักศึกษาไม่สามารถเห็นได้
                </p>
                <SolutionEditor
                  value={refSolution}
                  onChange={(v) => {
                    setRefSolution(v)
                    setUnitReport(null)
                  }}
                  label="เฉลยอ้างอิง"
                  language={language}
                />
              </>
            )}
            </>
            )}
          </div>

          {/* Test cases card */}
          <div className="rounded-xl border border-gray-200 bg-white p-5">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              {/* Problem type toggle — Unit mode is Python-only (#64), so the
                  toggle is hidden (forced I/O) in non-Python courses. */}
              {unitTestsAvailable ? (
                <div className="flex gap-1.5 mr-auto">
                  {(["io", "unit"] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => {
                        setProblemType(t)
                        setUnitReport(null)
                      }}
                      className={`rounded-lg border px-3 py-1 text-sm font-medium transition ${
                        problemType === t
                          ? "border-primary bg-primary text-white"
                          : "border-gray-200 text-slate-500 hover:border-primary hover:text-primary"
                      }`}
                    >
                      {t === "io" ? "I/O" : "Unit Test"}
                    </button>
                  ))}
                </div>
              ) : (
                <div className="mr-auto" />
              )}
              {/* Action buttons — AI generation is Python-only this release (#64). */}
              {!readOnly && aiAvailable && aiKey && !llmUnavailable && (
                <span className="inline-flex items-center gap-1.5">
                  <span
                    id="ai-key-badge"
                    role="img"
                    title={aiKeyBadgeLabel(aiKey)}
                    aria-label={aiKeyBadgeLabel(aiKey)}
                    className={`h-2.5 w-2.5 rounded-full ${aiKey.source === "personal" ? "bg-emerald-500" : "bg-slate-500"}`}
                  />
                  <button
                    type="button"
                    onClick={handleGenerate}
                    disabled={generating || !title.trim()}
                    title={!title.trim() ? "กรอกชื่อโจทย์ก่อน" : aiKeyBadgeLabel(aiKey)}
                    aria-describedby="ai-key-badge"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-sm text-indigo-700 transition hover:bg-indigo-100 disabled:opacity-40"
                  >
                    <FaMagic className="h-3 w-3" />
                    {generating ? "กำลังสร้าง..." : "สร้างด้วย AI"}
                  </button>
                </span>
              )}
              {!readOnly && (
              <button
                type="button"
                onClick={handleRunReference}
                disabled={verifying || !refSolution.trim() || (problemType === "unit" && !unitTestCode.trim())}
                className="inline-flex items-center gap-1.5 rounded-lg border border-violet-200 bg-violet-50 px-3 py-1.5 text-sm text-violet-700 transition hover:bg-violet-100 disabled:opacity-40"
              >
                <FaPlay className="h-3 w-3" />
                {verifying ? "กำลังรัน..." : "รันเฉลย"}
              </button>
              )}
              {problemType === "io" && refResults && (
                <button
                  type="button"
                  onClick={handleApplyAllFromRef}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-sm text-amber-700 transition hover:bg-amber-100"
                >
                  ใช้ค่าจากเฉลยทั้งหมด
                </button>
              )}
              {!readOnly && problemType === "io" && (
                <button
                  type="button"
                  onClick={addCase}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-sm text-secondary transition hover:bg-blue-100"
                >
                  <FaPlus className="h-3 w-3" />
                  เพิ่ม Test Case
                </button>
              )}
            </div>

            {/* Function name — unit mode only (optional) */}
            {problemType === "unit" && (
              <div className="mb-3">
                <Field label="ชื่อฟังก์ชัน (ไม่บังคับ)">
                  <input
                    type="text"
                    value={functionName}
                    onChange={(e) => setFunctionName(e.target.value)}
                    placeholder="เช่น add, fibonacci, is_palindrome — ใช้เป็น hint ให้ AI"
                    className="input-base w-full font-mono"
                  />
                </Field>
              </div>
            )}

            {/* Unit Test Code block — unit mode */}
            {problemType === "unit" ? (
              <>
                {errors.unitTestCode && (
                  <p className="mb-2 text-xs text-red-500">{errors.unitTestCode}</p>
                )}
                <p className="mb-2 text-xs text-slate-400">
                  เขียน assert ทดสอบฟังก์ชันของนักศึกษา — ตรวจทีละข้อ (assert ระดับบนสุด, คำสั่งที่มี assert ข้างใน หรือ def test_…) หยุดที่ข้อแรกที่ไม่ผ่าน · คะแนน = เต็ม × ข้อที่ผ่านต่อเนื่อง ÷ จำนวนข้อ
                </p>
                <p className="mb-2 text-xs text-slate-400">
                  นักศึกษาจะเห็นข้อความของ assert ข้อแรกที่ไม่ผ่าน — อย่าใส่ input หรือคำตอบในข้อความถ้าไม่อยากให้นักศึกษาเห็น เช่น{" "}
                  <code className="font-mono">assert add(-3, 5) == 2, &quot;บวกจำนวนลบกับจำนวนบวก&quot;</code>
                </p>
                {unitItemWarning && (
                  <p className="mb-2 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">
                    {unitItemWarning}
                  </p>
                )}
                <SolutionEditor
                  value={unitTestCode}
                  onChange={(v) => {
                    setUnitTestCode(v)
                    setUnitReport(null)
                  }}
                  label="Unit Test Code"
                  readOnly={readOnly}
                  placeholder={"# เช่น\nassert add(1, 2) == 3\nassert add(0, 0) == 0"}
                />
                {unitReport && (
                  <div className="mt-2 flex flex-col gap-2">
                    <p
                      className={`text-xs font-semibold ${
                        allItemsPassed(unitReport) ? "text-green-600" : "text-red-600"
                      }`}
                    >
                      ผลรันเฉลย: {unitReferenceHeadline(unitReport)}
                    </p>
                    {!allItemsPassed(unitReport) && (
                      <UnitCheckReportView
                        report={unitReport}
                        logOpen
                      />
                    )}
                  </div>
                )}
              </>
            ) : (
            <>
            {errors.testCases && (
              <p className="mb-3 text-xs text-red-500">{errors.testCases}</p>
            )}

            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-slate-500">
                {cases.length} ชุด · รวม {maxScore} คะแนน · นักศึกษาเห็น {visibleCaseCount(cases)} / {cases.length} ชุด
              </p>
              {!readOnly && (
              <button
                type="button"
                onClick={() => setCases((prev) => setAllHidden(prev))}
                title="ชุดที่ซ่อน: นักศึกษาไม่เห็น input / output แต่ยังรันทดสอบและเห็นว่าผ่านหรือไม่"
                className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-sm text-slate-600 transition hover:bg-slate-50"
              >
                {visibleCaseCount(cases) > 0 ? (
                  <><FaEyeSlash className="h-3 w-3" /> ซ่อนทั้งหมด</>
                ) : (
                  <><FaEye className="h-3 w-3" /> แสดงทั้งหมด</>
                )}
              </button>
              )}
            </div>

            <div className="flex flex-col gap-3">
              {cases.map((tc, idx) => (
                <div
                  key={idx}
                  className="rounded-lg border border-gray-200 bg-slate-50 p-4"
                >
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-500">
                      Test Case {idx + 1}
                    </span>
                    <div className="flex items-center gap-3">
                      <label className="flex items-center gap-1.5 text-xs text-slate-500">
                        <input
                          type="number"
                          min={0}
                          step={1}
                          value={tc.score}
                          onChange={(e) =>
                            updateCase(idx, { score: Math.max(0, Math.trunc(Number(e.target.value) || 0)) })
                          }
                          className="input-base w-16 py-0.5 text-right text-xs"
                          aria-label={`คะแนน Test Case ${idx + 1}`}
                        />
                        คะแนน
                      </label>
                      <label className={`flex items-center gap-1.5 text-xs text-slate-500 ${readOnly ? "" : "cursor-pointer"}`}>
                        <input
                          type="checkbox"
                          checked={tc.isHidden}
                          onChange={(e) => updateCase(idx, { isHidden: e.target.checked })}
                          className="h-3.5 w-3.5"
                        />
                        {tc.isHidden ? (
                          <><FaEyeSlash className="h-3 w-3" /> ซ่อน</>
                        ) : (
                          <><FaEye className="h-3 w-3" /> แสดง</>
                        )}
                      </label>
                      {!readOnly && cases.length > 1 && (
                        <button
                          type="button"
                          onClick={() => removeCase(idx)}
                          className="text-slate-300 transition hover:text-red-500"
                          title="ลบ test case นี้"
                        >
                          <FaTrash className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs text-slate-400">Input</label>
                      <textarea
                        value={tc.input}
                        onChange={(e) => updateCase(idx, { input: e.target.value })}
                        rows={3}
                        className="input-base w-full resize-y font-mono text-xs"
                        placeholder="ว่างได้ถ้าไม่มี input"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs text-slate-400">Expected Output</label>
                      <textarea
                        value={tc.expectedOutput}
                        onChange={(e) => updateCase(idx, { expectedOutput: e.target.value })}
                        rows={3}
                        className="input-base w-full resize-y font-mono text-xs"
                        placeholder="ผลลัพธ์ที่คาดหวัง"
                      />
                      {refResults && refResults[idx] && (
                        <div className="mt-1">
                          {(() => {
                            const r = refResults[idx]
                            if (!r.ok) {
                              return (
                                <p className="text-[11px] text-red-500">
                                  🔴 เฉลยรันไม่ผ่าน
                                  {r.stderr && (
                                    <span className="ml-1 font-mono">{r.stderr.slice(0, 80)}</span>
                                  )}
                                </p>
                              )
                            }
                            if (r.stdout.trim() === tc.expectedOutput.trim()) {
                              return (
                                <p className="text-[11px] text-green-600">✅ ตรงกับเฉลย</p>
                              )
                            }
                            return (
                              <div className="flex items-start justify-between gap-2">
                                <p className="text-[11px] text-amber-600">
                                  ⚠️ ไม่ตรงกับเฉลย · เฉลยได้:{" "}
                                  <code className="font-mono">{r.stdout || "(ว่าง)"}</code>
                                </p>
                                <button
                                  type="button"
                                  onClick={() => updateCase(idx, { expectedOutput: r.stdout })}
                                  className="shrink-0 rounded bg-amber-100 px-2 py-0.5 text-[11px] text-amber-700 hover:bg-amber-200"
                                >
                                  ใช้ค่านี้
                                </button>
                              </div>
                            )
                          })()}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
            </>
            )}
          </div>
        </div>

        {/* Right sidebar */}
        <div className="flex flex-col gap-4">
          <div className="rounded-xl border border-gray-200 bg-white p-5">
            <h2 className="mb-4 text-base font-semibold text-slate-700">ตั้งค่าโจทย์</h2>
            <div className="flex flex-col gap-4">
              <Field label="สัปดาห์">
                <div className="rounded-lg border border-gray-200 bg-slate-50 px-3 py-2 text-sm text-slate-600">
                  {activeWeek
                    ? `สัปดาห์ ${activeWeek.weekNo}${activeWeek.topic ? ` · ${activeWeek.topic}` : ""}`
                    : "–"}
                </div>
              </Field>
              <Field label="คะแนน *" error={errors.score}>
                {problemType === "unit" ? (
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={0}
                      value={score}
                      onChange={(e) => setScore(Number(e.target.value))}
                      className="input-base w-24 text-right"
                    />
                    <span className="text-sm text-slate-400">คะแนน</span>
                  </div>
                ) : (
                  <>
                    <div className="input-base w-24 bg-slate-50 text-right text-slate-500">
                      {maxScore}
                    </div>
                    <p className="mt-1 text-xs text-slate-400">รวมจากคะแนนของแต่ละ test case</p>
                  </>
                )}
              </Field>
              <Field label="ภาษา">
                <div className="input-base w-full bg-slate-50 text-slate-500">
                  {getLanguageConfig(language).label}
                </div>
                <p className="mt-1 text-xs text-slate-400">กำหนดจากภาษาของรายวิชา</p>
              </Field>
              <Field label="กำหนดส่ง (due_at)" error={errors.dueAt}>
                <DateTimeField label="กำหนดส่ง" value={dueAt} onChange={setDueAt} inputClass="input-base" />
              </Field>
              <Field label="วันปิดรับ (close_at)" error={errors.closeAt}>
                <DateTimeField label="วันปิดรับ" value={closeAt} onChange={setCloseAt} inputClass="input-base" />
                <p className="mt-1 text-[11px] text-slate-400">
                  หลังวันนี้ระบบจะไม่รับงานส่งอีก
                </p>
              </Field>
            </div>
          </div>

          {!readOnly && (
          <button
            type="submit"
            disabled={saving}
            className="flex items-center justify-center gap-2 rounded-xl bg-primary px-4 py-3 font-semibold text-white transition hover:bg-primary-hover disabled:opacity-50"
          >
            <FaSave className="h-4 w-4" />
            {saving ? "กำลังบันทึก..." : mode === "create" ? "สร้างโจทย์" : "บันทึกการแก้ไข"}
          </button>
          )}

          {/* Code Policy card */}
          <div className="rounded-xl border border-gray-200 bg-white p-5">
            <h2 className="mb-1 text-base font-semibold text-slate-700">นโยบาย Code</h2>
            <p className="mb-4 text-xs text-slate-400">
              keyword ที่ห้ามใช้ (Blacklist) หรือต้องมี (Whitelist)
            </p>
            <div className="flex flex-col gap-4">
              <div>
                <label className="mb-1.5 block text-sm font-medium text-slate-600">
                  Blacklist <span className="text-xs text-slate-400">(ห้ามใช้)</span>
                </label>
                <TagInput
                  tags={blacklist}
                  draft={blacklistDraft}
                  onDraftChange={setBlacklistDraft}
                  onAdd={(tag) => setBlacklist((prev) => prev.includes(tag) ? prev : [...prev, tag])}
                  onRemove={(tag) => setBlacklist((prev) => prev.filter((t) => t !== tag))}
                  placeholder="พิมพ์แล้วกด Enter หรือคั่นด้วย ,"
                  tagClassName="bg-red-50 text-red-700 border-red-200"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium text-slate-600">
                  Whitelist <span className="text-xs text-slate-400">(ต้องมี)</span>
                </label>
                <TagInput
                  tags={whitelist}
                  draft={whitelistDraft}
                  onDraftChange={setWhitelistDraft}
                  onAdd={(tag) => setWhitelist((prev) => prev.includes(tag) ? prev : [...prev, tag])}
                  onRemove={(tag) => setWhitelist((prev) => prev.filter((t) => t !== tag))}
                  placeholder="พิมพ์แล้วกด Enter หรือคั่นด้วย ,"
                  tagClassName="bg-green-50 text-green-700 border-green-200"
                />
              </div>
            </div>
          </div>
        </div>
      </div>
      </fieldset>
    </form>
  )
}

function Field({
  label,
  error,
  children,
}: {
  label: string
  error?: string
  children: React.ReactNode
}) {
  return (
    <div>
      <label className="mb-1 block text-sm font-medium text-slate-600">{label}</label>
      {children}
      {error && <p className="mt-1 text-xs text-red-500">{error}</p>}
    </div>
  )
}

function TagInput({
  tags,
  draft,
  onDraftChange,
  onAdd,
  onRemove,
  placeholder,
  tagClassName,
}: {
  tags: string[]
  draft: string
  onDraftChange: (v: string) => void
  onAdd: (tag: string) => void
  onRemove: (tag: string) => void
  placeholder?: string
  tagClassName?: string
}) {
  function commit() {
    parsePolicyTerms(draft).forEach(onAdd)
    onDraftChange("")
  }
  // A comma — typed or in pasted text — ends a term; the text after the last
  // comma stays in the box.
  function change(value: string) {
    const cut = value.lastIndexOf(",")
    if (cut === -1) return onDraftChange(value)
    parsePolicyTerms(value.slice(0, cut)).forEach(onAdd)
    onDraftChange(value.slice(cut + 1).trimStart())
  }
  return (
    <div className="rounded-lg border border-gray-200 bg-slate-50 p-2 focus-within:border-primary focus-within:ring-1 focus-within:ring-primary/30 transition">
      <div className="flex flex-wrap gap-1.5 mb-1.5">
        {tags.map((tag) => (
          <span
            key={tag}
            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium ${tagClassName}`}
          >
            {tag}
            <button
              type="button"
              onClick={() => onRemove(tag)}
              className="ml-0.5 text-current opacity-60 hover:opacity-100"
            >
              ×
            </button>
          </span>
        ))}
      </div>
      <input
        type="text"
        value={draft}
        onChange={(e) => change(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") { e.preventDefault(); commit() }
          if (e.key === "Backspace" && !draft && tags.length > 0) onRemove(tags[tags.length - 1])
        }}
        placeholder={placeholder}
        className="w-full bg-transparent text-sm outline-none placeholder:text-slate-400"
      />
    </div>
  )
}

// The tags plus whatever is still typed in the box, so leaving a term
// un-Entered doesn't silently drop it on save.
function withDraftTag(tags: string[], draft: string): string[] {
  const added = parsePolicyTerms(draft).filter((t) => !tags.includes(t))
  return added.length ? [...tags, ...new Set(added)] : tags
}

