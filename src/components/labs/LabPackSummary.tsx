import type { LabPack } from "@/lib/labs/pack"

/** What a Lab Pack holds: the files Students send, the steps and the rubric (preview + Version). */
export function LabPackSummary({
  pack,
  overlayFiles,
  fixtureNames,
  notices,
}: {
  pack: LabPack
  overlayFiles: string[]
  fixtureNames: string[]
  notices: string[]
}) {
  return (
    <div className="flex flex-col gap-3 text-sm text-slate-700">
      <p>
        <span className="font-medium">{pack.title}</span> · เต็ม {pack.maxPoints} คะแนน ·{" "}
        {pack.github ? (
          <>
            ส่งจาก GitHub ที่ tag <code className="rounded bg-slate-100 px-1 font-mono text-xs">{pack.github.tagName}</code> ·
            repository ไม่เกิน {pack.github.repoMaxMb} MB · ไฟล์ที่ต้องมี{" "}
          </>
        ) : (
          "ไฟล์ที่นักศึกษาส่ง "
        )}
        {(pack.github ? pack.github.requiredFiles : pack.files.map((f) => f.name)).map((name) => (
          <code key={name} className="mr-1 rounded bg-slate-100 px-1 font-mono text-xs">
            {name}
          </code>
        ))}
      </p>
      <div>
        <p className="text-xs font-medium text-slate-500">ขั้นตอนการตรวจ</p>
        <ul className="mt-1 flex flex-wrap gap-1.5">
          {pack.steps.map((s) => (
            <li key={s.id} className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs">
              {s.id} <span className="text-slate-400">({s.kind})</span>
            </li>
          ))}
        </ul>
      </div>
      <div>
        <p className="text-xs font-medium text-slate-500">Rubric</p>
        <table className="mt-1 w-full text-xs">
          <thead className="text-left text-slate-500">
            <tr>
              <th className="py-1 pr-2 font-normal">ข้อ</th>
              <th className="py-1 pr-2 font-normal">รายการ</th>
              <th className="py-1 pr-2 text-right font-normal">อัตโนมัติ</th>
              <th className="py-1 pr-2 text-right font-normal">ผู้สอนตรวจ</th>
              <th className="py-1 text-right font-normal">เต็ม</th>
            </tr>
          </thead>
          <tbody>
            {pack.rubric.map((r) => (
              <tr key={r.id} className="border-t border-gray-100">
                <td className="py-1 pr-2 font-mono">{r.id}</td>
                <td className="py-1 pr-2">{r.label}</td>
                <td className="py-1 pr-2 text-right">{r.auto?.points ?? "-"}</td>
                <td className="py-1 pr-2 text-right">{r.manual?.points ?? "-"}</td>
                <td className="py-1 text-right">{r.max}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-slate-500">
        overlay: {overlayFiles.length ? overlayFiles.join(", ") : "ไม่มี"} · fixtures: {fixtureNames.join(", ")}
      </p>
      {notices.length > 0 && (
        <ul className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
          {notices.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ul>
      )}
    </div>
  )
}
