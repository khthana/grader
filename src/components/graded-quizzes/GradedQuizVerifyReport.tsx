import { FaCheck, FaRedo, FaTimes } from "react-icons/fa"
import { VerifyStatusBadge } from "./VerifyStatusBadge"
import { TraceDiff } from "./TraceDiff"
import type { VerifyStatus } from "@/lib/graded-quizzes/repository"
import { canOpenSitting } from "@/lib/graded-quizzes/verify-status"
import type { ProgramReport, VerifyReport, VerifyStep } from "@/lib/graded-quizzes/verify"
import type { VerifierCheck } from "@/lib/graded-quizzes/verifier"

const STEP_LABELS: Record<VerifyStep, string> = {
  compile: "compile",
  run: "รัน 2 ครั้ง",
  o2: "-O2",
  sanitize: "ASan/UBSan",
  valgrind: "Valgrind",
  expected: "เทียบเฉลย",
}

const CHECK_LABELS: Record<VerifierCheck, string> = {
  stdout: "ผลลัพธ์ตรงเฉลย",
  "compile-ok": "compile ผ่าน",
  "compile-error": "compile ไม่ผ่าน",
}

/** Where a refused opening points to (#196). */
export const VERIFY_REPORT_ANCHOR = "verify-report"

/**
 * What the Verifier found for a Version (#141): the status, the toolchain, and
 * per question / Variant the step that failed, its words, the output diff and
 * any warnings. `onReverify` shows the "verify ใหม่" button (managers).
 */
export function GradedQuizVerifyReport({
  status,
  report,
  onReverify,
  busy = false,
}: {
  status: VerifyStatus
  report: VerifyReport | null
  onReverify?: () => void
  busy?: boolean
}) {
  if (status === "not-needed") return null
  return (
    <div id={VERIFY_REPORT_ANCHOR} className="scroll-mt-24 rounded-xl border border-gray-200 bg-white p-5 font-thai">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 font-semibold text-primary">
          ผลการ verify <VerifyStatusBadge status={status} />
        </h2>
        {onReverify && (
          <button
            onClick={onReverify}
            disabled={busy}
            className="inline-flex items-center gap-2 rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-slate-600 transition hover:bg-slate-50 disabled:opacity-50"
          >
            <FaRedo className="h-3 w-3" />
            {busy ? "กำลัง verify…" : "verify ใหม่"}
          </button>
        )}
      </div>
      {!canOpenSitting(status) && (
        <p className="mt-2 text-sm text-amber-700">ยังเปิดหน้าต่างสอบไม่ได้จนกว่าจะ verify ผ่าน</p>
      )}
      {report?.message && <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">{report.message}</p>}
      {report?.toolchain && (
        <p className="mt-2 break-all text-xs text-slate-400">
          {report.toolchain.compiler} · {report.toolchain.valgrind} · {report.toolchain.imageDigest} ·{" "}
          {new Date(report.verifiedAt).toLocaleString("th-TH")}
        </p>
      )}
      {report && report.programs.length > 0 && (
        <ul className="mt-3 flex flex-col divide-y divide-gray-100">
          {report.programs.map((p) => (
            <ProgramRow key={`${p.questionId}/${p.variantId ?? ""}`} program={p} />
          ))}
        </ul>
      )}
    </div>
  )
}

function ProgramRow({ program: p }: { program: ProgramReport }) {
  return (
    <li className="flex flex-col gap-2 py-2 text-sm">
      <p className="flex flex-wrap items-center gap-2">
        {p.ok ? <FaCheck className="h-3 w-3 text-green-600" /> : <FaTimes className="h-3 w-3 text-red-600" />}
        <span className="font-medium text-slate-700">
          ข้อ {p.questionId}
          {p.variantId && ` · ${p.variantId}`}
        </span>
        <span className="text-xs text-slate-400">{CHECK_LABELS[p.check]}</span>
        {p.failedStep && (
          <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] text-red-700">
            {STEP_LABELS[p.failedStep]}
          </span>
        )}
        <span className={p.ok ? "text-slate-500" : "text-red-700"}>{p.message}</span>
      </p>
      {/* Steps the Verifier skipped after a plain failure (#178); old reports have none. */}
      {p.failedStep && p.notRun && p.notRun.length > 0 && (
        <p className="text-xs text-slate-400">
          ไม่ได้รัน ({STEP_LABELS[p.failedStep]} ไม่ผ่าน): {p.notRun.map((s) => STEP_LABELS[s]).join(", ")}
        </p>
      )}
      {p.warnings.length > 0 && (
        <pre className="overflow-x-auto rounded-lg bg-yellow-50 p-2 font-mono text-xs text-yellow-800">
          {p.warnings.join("\n")}
        </pre>
      )}
      {p.detail && (
        <pre className="max-h-48 overflow-auto rounded-lg bg-slate-50 p-2 font-mono text-xs text-slate-600">{p.detail}</pre>
      )}
      {p.diff && <TraceDiff diff={p.diff} legend="เทียบกับที่ควรได้" empty="(ไม่มีผลลัพธ์)" />}
    </li>
  )
}
