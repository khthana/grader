import { penaltyText } from "@/lib/labs/penalty"
import type { StudentLabResult, StudentLabStep } from "@/lib/labs/student-view"

// One checked Lab Submission as the Student View shapes it (#161). Every piece
// of program / compiler output is rendered as text in <pre> — React escapes it.

const KIND_LABEL: Record<StudentLabStep["kind"], string> = {
  build: "คอมไพล์",
  io: "ทดสอบ input / output",
  "io-check": "ตรวจหน่วยความจำ",
  run: "ทดสอบ",
}

const pass = (ok: boolean) =>
  ok ? <span className="text-green-700">ผ่าน</span> : <span className="text-red-700">ไม่ผ่าน</span>

function Lines({ lines }: { lines: string[] }) {
  if (lines.length === 0) return null
  return (
    <pre className="mt-2 max-h-80 overflow-auto rounded-md bg-slate-900 p-3 text-xs leading-relaxed text-slate-100">
      {lines.join("\n")}
    </pre>
  )
}

function Killed({ text }: { text: string | null }) {
  return text ? <p className="mt-1 text-xs text-amber-700">{text}</p> : null
}

function StepBody({ step }: { step: StudentLabStep }) {
  if (step.skipped) return <p className="text-sm text-slate-400">ข้าม — ขั้นก่อนหน้าไม่ผ่าน</p>
  switch (step.kind) {
    case "build":
      return (
        <div className="text-sm">
          <p>
            {pass(step.ok)}
            {step.warnings !== null && <span className="ml-3 text-slate-500">warning {step.warnings}</span>}
            {step.errors > 0 && <span className="ml-3 text-slate-500">error {step.errors}</span>}
          </p>
          <Killed text={step.killed} />
          <Lines lines={step.output} />
        </div>
      )
    case "io":
      return (
        <div className="text-sm">
          <p>
            ผ่าน {step.passed}/{step.total} กรณี
          </p>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead>
                <tr className="border-b border-gray-200 text-left text-slate-500">
                  <th className="py-1.5 pr-3 font-medium">กรณี</th>
                  <th className="px-3 py-1.5 font-medium">ผล</th>
                  <th className="px-3 py-1.5 font-medium">input</th>
                  <th className="px-3 py-1.5 font-medium">ผลที่ควรได้</th>
                  <th className="px-3 py-1.5 font-medium">บรรทัดสุดท้ายที่พิมพ์</th>
                </tr>
              </thead>
              <tbody>
                {step.cases.map((c) => (
                  <tr key={c.id} className="border-b border-gray-100 align-top last:border-0">
                    <td className="py-1.5 pr-3">
                      {c.label || c.id}
                      {c.hidden && <span className="ml-1 text-xs text-slate-400">(ซ่อน)</span>}
                    </td>
                    <td className="px-3 py-1.5">
                      {pass(c.passed)}
                      <Killed text={c.killed} />
                    </td>
                    {c.failure ? (
                      <>
                        <td className="px-3 py-1.5">
                          <pre className="whitespace-pre-wrap font-mono text-xs">{c.failure.input}</pre>
                        </td>
                        <td className="px-3 py-1.5">
                          <pre className="whitespace-pre-wrap font-mono text-xs">{c.failure.expected}</pre>
                        </td>
                        <td className="px-3 py-1.5">
                          <pre className="whitespace-pre-wrap font-mono text-xs">{c.failure.lastLine}</pre>
                        </td>
                      </>
                    ) : (
                      <td colSpan={3} className="px-3 py-1.5 text-slate-300">
                        —
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )
    case "io-check":
      return (
        <div className="text-sm">
          <p>{step.clean ? <span className="text-green-700">ไม่พบปัญหา</span> : <span className="text-red-700">พบปัญหา</span>}</p>
          {step.cases
            .filter((c) => c.report)
            .map((c) => (
              <div key={c.id} className="mt-2">
                <p className="text-xs text-slate-600">
                  กรณี {c.label || c.id}
                  {c.hidden && <span className="ml-1 text-slate-400">(ซ่อน)</span>}
                </p>
                <Killed text={c.killed} />
                <Lines lines={c.output} />
              </div>
            ))}
        </div>
      )
    case "run":
      return (
        <div className="text-sm">
          <p>
            {pass(step.ok)}
            {step.passed !== null && step.total !== null && (
              <span className="ml-3 text-slate-500">
                ผ่าน {step.passed}/{step.total}
              </span>
            )}
          </p>
          <Killed text={step.killed} />
        </div>
      )
  }
}

export function LabResultView({ result }: { result: StudentLabResult }) {
  const max = result.rubric.reduce((sum, r) => sum + (r.auto?.points ?? 0), 0)
  return (
    <div className="flex flex-col gap-4">
      {result.missingFiles.length > 0 && (
        <section className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
          <h3 className="mb-1 font-medium">ไม่พบไฟล์ที่ต้องมีใน commit นี้</h3>
          <ul className="list-disc pl-5 font-mono">
            {result.missingFiles.map((name) => (
              <li key={name}>{name}</li>
            ))}
          </ul>
          <p className="mt-1 text-xs">ระบบตรวจส่วนอื่นต่อตามปกติ — เพิ่มไฟล์แล้ว push และย้าย tag ก่อนกดส่งงานใหม่</p>
        </section>
      )}
      {result.steps.map((step) => (
        <section key={step.id} className="rounded-lg border border-gray-200 p-4">
          <h3 className="mb-2 text-sm font-medium text-slate-700">
            {step.label} <span className="text-xs font-normal text-slate-400">· {KIND_LABEL[step.kind]}</span>
          </h3>
          <StepBody step={step} />
        </section>
      ))}

      {result.hints && result.hints.length > 0 && (
        <section className="rounded-lg border border-amber-200 bg-amber-50 p-4">
          <h3 className="mb-2 text-sm font-medium text-amber-800">ข้อสังเกต</h3>
          <ul className="list-disc pl-5 text-sm text-amber-800">
            {result.hints.map((h) => (
              <li key={h.id}>{h.label}</li>
            ))}
          </ul>
        </section>
      )}

      <section className="rounded-lg border border-gray-200 p-4">
        <h3 className="mb-2 text-sm font-medium text-slate-700">
          คะแนนอัตโนมัติ {result.autoTotal}/{max}
        </h3>
        <table className="w-full text-sm">
          <tbody>
            {result.rubric.map((r) => (
              <tr key={r.id} className="border-b border-gray-100 last:border-0">
                <td className="py-1.5 pr-3">{r.label || r.id}</td>
                <td className="px-3 py-1.5 text-right">
                  {r.auto ? `${r.auto.earned}/${r.auto.points}` : ""}
                  {r.manual && (
                    <span className="ml-2 text-xs text-slate-400">
                      + ผู้สอนตรวจ {r.manual.points} คะแนน{result.manualPending.includes(r.id) ? " (รอตรวจ)" : ""}
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {result.penalties.length > 0 && (
        <section className="rounded-lg border border-red-200 bg-red-50 p-4">
          <h3 className="mb-2 text-sm font-medium text-red-800">หักคะแนน</h3>
          <ul className="list-disc pl-5 text-sm text-red-800">
            {result.penalties.map((p) => (
              <li key={p.id}>
                {penaltyText(p)}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-red-700">
            {result.scoreAfterPenalties !== null
              ? `คะแนนหลังหัก ${result.scoreAfterPenalties}`
              : "หักจากคะแนนรวมทั้งส่วนอัตโนมัติและส่วนที่ผู้สอนตรวจ"}
          </p>
        </section>
      )}
    </div>
  )
}
