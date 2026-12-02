import type { LabVersionDetail } from "@/lib/labs/repository"
import { FixturesStatusBadge } from "./FixturesStatusBadge"

const show = (v: unknown) => (v === undefined ? "(ไม่มีในผลตรวจ)" : JSON.stringify(v))

/** One Version's Fixtures: where it is in the queue, or each Fixture with what didn't match. */
export function FixturesReport({ version }: { version: LabVersionDetail }) {
  const run = version.fixturesRun
  const waiting = version.fixturesStatus === "pending" ? run?.status : undefined
  return (
    <div className="flex flex-col gap-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <FixturesStatusBadge status={version.fixturesStatus} />
        {waiting === "queued" && <span className="text-xs text-slate-500">รอคิว…</span>}
        {waiting === "running" && <span className="text-xs text-slate-500">กำลังตรวจ…</span>}
        {version.identity && (
          <span className="text-xs text-slate-400">
            {version.identity.compiler} · {version.identity.valgrind}
          </span>
        )}
      </div>
      {/* Back in the queue after the Runner couldn't be reached — retried until it can. */}
      {waiting === "queued" && run?.error && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">ลองใหม่อัตโนมัติ — ครั้งก่อน: {run.error}</p>
      )}
      {version.fixturesError && <p className="rounded-lg bg-red-50 px-3 py-2 text-red-700">{version.fixturesError}</p>}
      {version.fixturesReport && (
        <ul className="flex flex-col gap-2">
          {version.fixturesReport.fixtures.map((f) => (
            <li key={f.name} className="rounded-lg border border-gray-200 px-3 py-2">
              <p className="flex items-center gap-2">
                <span className={f.mismatches.length ? "text-red-600" : "text-green-600"}>
                  {f.mismatches.length ? "✗" : "✓"}
                </span>
                <code className="font-mono text-xs">{f.name}</code>
                <span className="text-xs text-slate-500">
                  คะแนนอัตโนมัติ {f.result.auto_total}
                </span>
              </p>
              {f.mismatches.length > 0 && (
                <table className="mt-2 w-full text-xs">
                  <thead className="text-left text-slate-500">
                    <tr>
                      <th className="py-1 pr-2 font-normal">ค่า</th>
                      <th className="py-1 pr-2 font-normal">ต้องได้</th>
                      <th className="py-1 font-normal">ได้จริง</th>
                    </tr>
                  </thead>
                  <tbody className="font-mono">
                    {f.mismatches.map((m) => (
                      <tr key={m.key} className="border-t border-gray-100">
                        <td className="py-1 pr-2">{m.key}</td>
                        <td className="py-1 pr-2 text-green-700">{show(m.expected)}</td>
                        <td className="py-1 text-red-700">{show(m.actual)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
